import { afterEach, describe, expect, it } from 'vitest';
import { getEnv, resetEnvCache, validateEnv } from '../src/lib/env.js';

const ALLOWED_LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

describe('LOG_LEVEL environment validation', () => {
  const originalLogLevel = process.env.LOG_LEVEL;

  afterEach(() => {
    if (originalLogLevel === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = originalLogLevel;
    resetEnvCache();
  });

  it('defaults to info when LOG_LEVEL is unset', () => {
    delete process.env.LOG_LEVEL;
    resetEnvCache();
    expect(getEnv().LOG_LEVEL).toBe('info');
  });

  it.each(ALLOWED_LOG_LEVELS)('accepts allowed LOG_LEVEL value: %s', (level) => {
    process.env.LOG_LEVEL = level;
    resetEnvCache();
    expect(getEnv().LOG_LEVEL).toBe(level);
  });

  it.each(['verbose', 'INFO', 'warning', '', 'debug '])(
    'rejects invalid LOG_LEVEL value: %j',
    (invalid) => {
      process.env.LOG_LEVEL = invalid;
      resetEnvCache();
      expect(() => validateEnv()).toThrow();
    }
  );
});
