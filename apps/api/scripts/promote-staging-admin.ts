import readline from 'node:readline';
import { PrismaClient, type Role } from '@prisma/client';
import {
  assertStagingNeonUrl,
  parseBootstrapMode,
  readStagingDatabaseUrl,
  type BootstrapMode,
} from './staging-safety.js';

export type AdminPromotionStatus =
  | 'promoted'
  | 'would_promote'
  | 'already_admin'
  | 'not_found'
  | 'unverified';

export interface MinimalUserRecord {
  id: string;
  role: Role;
  emailVerified: boolean;
}

export interface AdminPromotionDb {
  user: {
    findFirst(args: {
      where: { email: { equals: string; mode: 'insensitive' } };
      select: { id: true; role: true; emailVerified: true };
    }): Promise<MinimalUserRecord | null>;
    update(args: {
      where: { id: string };
      data: { role: 'ADMIN' };
      select: { id: true; role: true };
    }): Promise<{ id: string; role: Role }>;
    count?(): Promise<number>;
  };
}

export interface AdminPromotionResult {
  mode: BootstrapMode;
  status: AdminPromotionStatus;
  dbWrites: number;
  /** Anonymized account flags (never includes email, name, or user ID). */
  matchedUser?: {
    role: Role;
    emailVerified: boolean;
  };
  /** Anonymized diagnostics when status is not_found (never includes email text). */
  diagnostics?: {
    inputLength: number;
    controlCharsStripped: boolean;
    existingUserCount?: number;
  };
}

/**
 * Strips ANSI/bracketed-paste escape sequences (e.g. \x1b[200~ ... \x1b[201~)
 * and ASCII control characters that raw-mode or pasted terminal input can inject.
 */
export function sanitizeEmailInput(raw: string): {
  email: string;
  controlCharsStripped: boolean;
} {
  // eslint-disable-next-line no-control-regex
  const withoutAnsi = raw.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
  // eslint-disable-next-line no-control-regex
  const withoutCtrl = withoutAnsi.replace(/[\x00-\x1f\x7f]/g, '');
  const trimmed = withoutCtrl.trim().toLowerCase();
  return {
    email: trimmed,
    controlCharsStripped: withoutCtrl.length !== raw.length,
  };
}

/**
 * Prompts interactively for an email with terminal echo disabled so the address
 * is never printed to screen, shell history, or logs. Works identically in zsh/bash.
 * Safely handles bracketed paste (\x1b[200~...\x1b[201~) and ignores escape keys.
 */
async function promptHiddenEmail(): Promise<string> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new Error('Interactive prompt requires a TTY. Set BOOTSTRAP_ADMIN_EMAIL or pass --email-stdin.');
  }

  return new Promise((resolve, reject) => {
    process.stderr.write('Staging admin email (hidden): ');
    const stdin = process.stdin;
    stdin.resume();
    stdin.setEncoding('utf8');
    const wasRaw = stdin.isRaw ?? false;
    stdin.setRawMode(true);

    let buffer = '';
    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(wasRaw);
      stdin.pause();
      process.stderr.write('\n');
    };

    const onData = (chunk: string) => {
      if (chunk.includes('\u0003')) {
        cleanup();
        reject(new Error('Prompt cancelled.'));
        return;
      }

      // Strip ANSI/bracketed-paste sequences from pasted chunks
      // eslint-disable-next-line no-control-regex
      const cleaned = chunk.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
      for (const ch of cleaned) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(sanitizeEmailInput(buffer).email);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          buffer = buffer.slice(0, -1);
          continue;
        }
        if (ch.charCodeAt(0) < 0x20) {
          continue;
        }
        buffer += ch;
      }
    };

    stdin.on('data', onData);
  });
}

async function readEmailFromStdin(): Promise<string> {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  try {
    for await (const line of rl) {
      const trimmed = line.trim();
      if (trimmed) return trimmed;
    }
    return '';
  } finally {
    rl.close();
  }
}

export async function resolveTargetEmail(params: {
  argv: string[];
  env: NodeJS.ProcessEnv;
  isTTY: boolean;
  promptFn?: () => Promise<string>;
  stdinFn?: () => Promise<string>;
}): Promise<string> {
  const fromEnv = params.env.BOOTSTRAP_ADMIN_EMAIL?.trim() ?? '';
  if (fromEnv) return fromEnv;

  if (params.argv.includes('--email-stdin')) {
    const fn = params.stdinFn ?? readEmailFromStdin;
    return (await fn()).trim();
  }

  if (params.argv.includes('--prompt') || params.isTTY) {
    const fn = params.promptFn ?? promptHiddenEmail;
    return (await fn()).trim();
  }

  return '';
}

/**
 * Promotes an ALREADY-REGISTERED, email-verified user to ADMIN via server-side DB access.
 * Never hardcodes credentials, never creates fake users, and never logs email addresses.
 */
export async function promoteAdminByEmail(params: {
  email: string;
  mode: BootstrapMode;
  prisma: AdminPromotionDb;
}): Promise<AdminPromotionResult> {
  const { email: normalizedEmail, controlCharsStripped } = sanitizeEmailInput(params.email);
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error(
      `Staging admin email must be a valid email address (received length=${normalizedEmail.length}).`
    );
  }

  // Case-insensitive lookup handles any mixed-case email stored by OAuth providers
  const user = await params.prisma.user.findFirst({
    where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
    select: { id: true, role: true, emailVerified: true },
  });

  if (!user) {
    const existingUserCount =
      typeof params.prisma.user.count === 'function'
        ? await params.prisma.user.count()
        : undefined;
    return {
      mode: params.mode,
      status: 'not_found',
      dbWrites: 0,
      diagnostics: {
        inputLength: normalizedEmail.length,
        controlCharsStripped,
        ...(existingUserCount !== undefined ? { existingUserCount } : {}),
      },
    };
  }

  const matchedUser = { role: user.role, emailVerified: user.emailVerified };

  if (user.role === 'ADMIN') {
    return { mode: params.mode, status: 'already_admin', dbWrites: 0, matchedUser };
  }

  if (!user.emailVerified) {
    return { mode: params.mode, status: 'unverified', dbWrites: 0, matchedUser };
  }

  if (params.mode === 'dry-run') {
    return { mode: 'dry-run', status: 'would_promote', dbWrites: 0, matchedUser };
  }

  await params.prisma.user.update({
    where: { id: user.id },
    data: { role: 'ADMIN' },
    select: { id: true, role: true },
  });

  return { mode: 'apply', status: 'promoted', dbWrites: 1, matchedUser: { role: 'ADMIN', emailVerified: true } };
}

async function main() {
  const argv = process.argv.slice(2);
  const mode = parseBootstrapMode(argv);
  const dbUrl = readStagingDatabaseUrl();
  assertStagingNeonUrl(dbUrl);

  const email = await resolveTargetEmail({
    argv,
    env: process.env,
    isTTY: Boolean(process.stdin.isTTY && process.stderr.isTTY),
  });

  if (!email) {
    console.log(
      JSON.stringify(
        {
          script: 'promote-staging-admin',
          mode,
          status: 'skipped_missing_email',
          dbWrites: 0,
          targetVerified: 'direct-neon-ssl',
          note: 'Run in an interactive terminal (hidden prompt), pass --email-stdin, or set BOOTSTRAP_ADMIN_EMAIL. No DB writes executed.',
        },
        null,
        2
      )
    );
    return;
  }

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    const result = await promoteAdminByEmail({ email, mode, prisma });
    console.log(
      JSON.stringify(
        {
          script: 'promote-staging-admin',
          ...result,
          targetVerified: 'direct-neon-ssl',
        },
        null,
        2
      )
    );
    if (result.status === 'not_found' || result.status === 'unverified') {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

const isDirectExecution = process.argv[1]?.endsWith('promote-staging-admin.ts');
if (isDirectExecution) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : 'Admin promotion failed.');
    process.exit(1);
  });
}
