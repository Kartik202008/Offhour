import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient, type Role } from '@prisma/client';
import { hashPassword } from 'better-auth/crypto';
import {
  assertStagingNeonUrl,
  parseBootstrapMode,
  readStagingDatabaseUrl,
  type BootstrapMode,
} from './staging-safety.js';

export const MIN_OWNER_PASSWORD_LENGTH = 12;
export const MAX_OWNER_PASSWORD_LENGTH = 128;

export interface ProvisionOwnerDb {
  user: {
    findFirst(args: {
      where: { email: { equals: string; mode: 'insensitive' } };
      select: { id: true; email: true; role: true; emailVerified: true };
    }): Promise<{ id: string; email: string; role: Role; emailVerified: boolean } | null>;
    create(args: {
      data: {
        email: string;
        name: string;
        role: 'ADMIN';
        emailVerified: true;
      };
      select: { id: true };
    }): Promise<{ id: string }>;
    update(args: {
      where: { id: string };
      data: { role: 'ADMIN'; emailVerified: true };
      select: { id: true };
    }): Promise<{ id: string }>;
  };
  account: {
    findFirst(args: {
      where: { userId: string; providerId: 'credential' };
      select: { id: true };
    }): Promise<{ id: string } | null>;
    create(args: {
      data: {
        userId: string;
        accountId: string;
        providerId: 'credential';
        password: string;
      };
      select: { id: true };
    }): Promise<{ id: string }>;
    update(args: {
      where: { id: string };
      data: { password: string };
      select: { id: true };
    }): Promise<{ id: string }>;
  };
}

export interface ProvisionOwnerResult {
  mode: BootstrapMode;
  action:
    | 'would_create'
    | 'would_update_credential'
    | 'created'
    | 'updated_credential';
  role: 'ADMIN';
  emailVerified: true;
  credentialLinked: true;
  dbWrites: number;
}

/**
 * Reads ADMIN_OWNER_EMAIL exclusively from apps/api/.env.staging (or an explicit path).
 * Never falls back to apps/api/.env or hardcoded values.
 */
export function readStagingOwnerEmail(
  envFilePath = path.resolve(path.dirname(__filename), '../.env.staging')
): string {
  if (!fs.existsSync(envFilePath)) {
    throw new Error('Staging env file not found (expected apps/api/.env.staging).');
  }
  const content = fs.readFileSync(envFilePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    if (line.slice(0, eqIdx).trim() === 'ADMIN_OWNER_EMAIL') {
      const value = line
        .slice(eqIdx + 1)
        .trim()
        .replace(/^["']|["']$/g, '')
        .toLowerCase();
      if (!value || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        throw new Error('ADMIN_OWNER_EMAIL in apps/api/.env.staging is missing or invalid.');
      }
      return value;
    }
  }
  throw new Error('ADMIN_OWNER_EMAIL is missing in apps/api/.env.staging.');
}

export function validateOwnerPassword(password: string): void {
  if (password.length < MIN_OWNER_PASSWORD_LENGTH) {
    throw new Error(`Owner password must be at least ${MIN_OWNER_PASSWORD_LENGTH} characters.`);
  }
  if (password.length > MAX_OWNER_PASSWORD_LENGTH) {
    throw new Error(`Owner password must be at most ${MAX_OWNER_PASSWORD_LENGTH} characters.`);
  }
}

/**
 * Prompts interactively with terminal echo disabled. Never logs or stores input.
 */
async function promptHidden(label: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stderr.isTTY) {
    throw new Error(
      'Interactive hidden prompt requires a TTY. Run this script directly in your local terminal.'
    );
  }

  return new Promise((resolve, reject) => {
    process.stderr.write(label);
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
      // Strip ANSI/bracketed-paste escape sequences
      // eslint-disable-next-line no-control-regex
      const cleaned = chunk.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '');
      for (const ch of cleaned) {
        if (ch === '\r' || ch === '\n') {
          cleanup();
          resolve(buffer);
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          buffer = buffer.slice(0, -1);
          continue;
        }
        if (ch.charCodeAt(0) < 0x20) continue;
        buffer += ch;
      }
    };

    stdin.on('data', onData);
  });
}

/**
 * Provisions or updates ONLY the configured ADMIN_OWNER_EMAIL account using
 * Better Auth's native salted scrypt hashPassword(). Never touches other users.
 * Never logs emails, passwords, or hashes.
 */
export async function provisionOwnerAccount(params: {
  ownerEmail: string;
  password?: string;
  mode: BootstrapMode;
  prisma: ProvisionOwnerDb;
  hashFn?: (password: string) => Promise<string>;
}): Promise<ProvisionOwnerResult> {
  const normalizedEmail = params.ownerEmail.trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw new Error('ADMIN_OWNER_EMAIL must be a valid email address.');
  }

  const existing = await params.prisma.user.findFirst({
    where: { email: { equals: normalizedEmail, mode: 'insensitive' } },
    select: { id: true, email: true, role: true, emailVerified: true },
  });

  if (params.mode === 'dry-run') {
    return {
      mode: 'dry-run',
      action: existing ? 'would_update_credential' : 'would_create',
      role: 'ADMIN',
      emailVerified: true,
      credentialLinked: true,
      dbWrites: 0,
    };
  }

  if (params.password === undefined) {
    throw new Error('Password is required in apply mode.');
  }
  validateOwnerPassword(params.password);

  const hash = await (params.hashFn ?? hashPassword)(params.password);
  let userId: string;
  let dbWrites = 0;
  let action: 'created' | 'updated_credential';

  if (!existing) {
    const created = await params.prisma.user.create({
      data: {
        email: normalizedEmail,
        name: 'OFFHOUR Owner',
        role: 'ADMIN',
        emailVerified: true,
      },
      select: { id: true },
    });
    userId = created.id;
    dbWrites++;
    action = 'created';
  } else {
    await params.prisma.user.update({
      where: { id: existing.id },
      data: { role: 'ADMIN', emailVerified: true },
      select: { id: true },
    });
    userId = existing.id;
    dbWrites++;
    action = 'updated_credential';
  }

  const existingCred = await params.prisma.account.findFirst({
    where: { userId, providerId: 'credential' },
    select: { id: true },
  });

  if (existingCred) {
    await params.prisma.account.update({
      where: { id: existingCred.id },
      data: { password: hash },
      select: { id: true },
    });
  } else {
    await params.prisma.account.create({
      data: {
        userId,
        accountId: userId,
        providerId: 'credential',
        password: hash,
      },
      select: { id: true },
    });
  }
  dbWrites++;

  return {
    mode: 'apply',
    action,
    role: 'ADMIN',
    emailVerified: true,
    credentialLinked: true,
    dbWrites,
  };
}

async function main() {
  const argv = process.argv.slice(2);
  // Explicitly disallow passing password via CLI flags (prevents shell history / ps leaks)
  if (argv.some((a) => a.toLowerCase().includes('password'))) {
    throw new Error('Passwords must never be passed as CLI arguments. Use the hidden prompt.');
  }

  const mode = parseBootstrapMode(argv);
  const dbUrl = readStagingDatabaseUrl();
  assertStagingNeonUrl(dbUrl);
  const ownerEmail = readStagingOwnerEmail();

  let password: string | undefined;
  if (mode === 'apply') {
    const first = await promptHidden(
      `New owner password (hidden, min ${MIN_OWNER_PASSWORD_LENGTH} chars): `
    );
    validateOwnerPassword(first);
    const second = await promptHidden('Confirm owner password (hidden): ');
    if (first !== second) {
      throw new Error('Passwords do not match. No database changes executed.');
    }
    password = first;
  }

  const prisma = new PrismaClient({ datasources: { db: { url: dbUrl } } });
  try {
    const result =
      mode === 'dry-run'
        ? await provisionOwnerAccount({ ownerEmail, mode: 'dry-run', prisma })
        : await prisma.$transaction(async (tx) =>
            provisionOwnerAccount({ ownerEmail, password, mode: 'apply', prisma: tx })
          );

    console.log(
      JSON.stringify(
        {
          script: 'provision-staging-owner',
          ...result,
          targetVerified: 'direct-neon-ssl',
        },
        null,
        2
      )
    );
  } finally {
    await prisma.$disconnect().catch(() => {});
  }
}

const isDirectExecution = process.argv[1]?.endsWith('provision-staging-owner.ts');
if (isDirectExecution) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : 'Owner provisioning failed.');
    process.exit(1);
  });
}
