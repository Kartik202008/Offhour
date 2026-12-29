import fs from 'node:fs';
import path from 'node:path';

export interface StagingUrlCheckResult {
  protocol: 'postgresql:' | 'postgres:';
  sslMode: string;
}

/**
 * Reads DATABASE_URL exclusively from apps/api/.env.staging (resolved relative to
 * this script's directory when no explicit path is given). Never falls back to apps/api/.env.
 */
export function readStagingDatabaseUrl(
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
    const key = line.slice(0, eqIdx).trim();
    if (key === 'DATABASE_URL') {
      const value = line
        .slice(eqIdx + 1)
        .trim()
        .replace(/^["']|["']$/g, '');
      if (!value) {
        throw new Error('DATABASE_URL is empty in staging env file.');
      }
      return value;
    }
  }

  throw new Error('DATABASE_URL is missing in staging env file.');
}

/**
 * Strictly validates that the target URL is a direct (unpooled) Neon PostgreSQL
 * connection with SSL enabled. Error messages never include credentials or hostnames.
 */
export function assertStagingNeonUrl(rawUrl: string): StagingUrlCheckResult {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('DATABASE_URL is not a valid URL.');
  }

  if (parsed.protocol !== 'postgresql:' && parsed.protocol !== 'postgres:') {
    throw new Error('DATABASE_URL must use postgresql:// or postgres:// protocol.');
  }

  if (!parsed.username || !parsed.password || !parsed.pathname || parsed.pathname === '/') {
    throw new Error('DATABASE_URL must include credentials and a database name.');
  }

  if (!parsed.hostname.endsWith('.neon.tech')) {
    throw new Error('Refusing to run: DATABASE_URL hostname is not a Neon (*.neon.tech) host.');
  }

  if (parsed.hostname.includes('-pooler')) {
    throw new Error('Refusing to run: DATABASE_URL must be a direct (unpooled) Neon hostname.');
  }

  const sslMode = parsed.searchParams.get('sslmode') ?? '';
  if (sslMode !== 'require' && sslMode !== 'verify-full' && sslMode !== 'verify-ca') {
    throw new Error('Refusing to run: DATABASE_URL must enforce SSL (sslmode=require).');
  }

  return {
    protocol: parsed.protocol,
    sslMode,
  };
}

export type BootstrapMode = 'dry-run' | 'apply';

/**
 * Defaults strictly to dry-run. Writing requires BOTH --apply and --confirm-staging.
 */
export function parseBootstrapMode(argv: string[]): BootstrapMode {
  const wantsApply = argv.includes('--apply');
  const confirmedStaging = argv.includes('--confirm-staging');

  if (wantsApply && !confirmedStaging) {
    throw new Error('Refusing to write: --apply requires explicit --confirm-staging flag.');
  }

  return wantsApply && confirmedStaging ? 'apply' : 'dry-run';
}
