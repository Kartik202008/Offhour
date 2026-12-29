import { describe, expect, it, vi } from 'vitest';
import { verifyPassword } from 'better-auth/crypto';
import {
  provisionOwnerAccount,
  validateOwnerPassword,
  type ProvisionOwnerDb,
} from '../scripts/provision-staging-owner.js';

function createMockDb(params: {
  existingUser?: { id: string; email: string; role: 'CUSTOMER' | 'ADMIN'; emailVerified: boolean } | null;
  existingCredId?: string | null;
}) {
  const userCreate = vi.fn().mockResolvedValue({ id: 'owner-uuid-1' });
  const userUpdate = vi.fn().mockResolvedValue({ id: params.existingUser?.id ?? 'owner-uuid-1' });
  const userFindFirst = vi.fn().mockResolvedValue(params.existingUser ?? null);
  const accountFindFirst = vi
    .fn()
    .mockResolvedValue(params.existingCredId ? { id: params.existingCredId } : null);
  const accountCreate = vi.fn().mockResolvedValue({ id: 'cred-uuid-1' });
  const accountUpdate = vi.fn().mockResolvedValue({ id: params.existingCredId ?? 'cred-uuid-1' });

  const db: ProvisionOwnerDb = {
    user: { findFirst: userFindFirst, create: userCreate, update: userUpdate },
    account: { findFirst: accountFindFirst, create: accountCreate, update: accountUpdate },
  };
  return { db, userCreate, userUpdate, userFindFirst, accountCreate, accountUpdate };
}

describe('one-time staging owner provisioning script', () => {
  it('enforces strong owner password length bounds (12..128)', () => {
    expect(() => validateOwnerPassword('short')).toThrow(/at least 12/);
    expect(() => validateOwnerPassword('a'.repeat(129))).toThrow(/at most 128/);
    expect(() => validateOwnerPassword('ValidOwnerPass!2026')).not.toThrow();
  });

  it('defaults safely to dry-run with zero database writes', async () => {
    const mock = createMockDb({ existingUser: null });
    const res = await provisionOwnerAccount({
      ownerEmail: 'Owner@Offhour.Test',
      mode: 'dry-run',
      prisma: mock.db,
    });
    expect(res).toEqual({
      mode: 'dry-run',
      action: 'would_create',
      role: 'ADMIN',
      emailVerified: true,
      credentialLinked: true,
      dbWrites: 0,
    });
    expect(mock.userCreate).not.toHaveBeenCalled();
    expect(mock.accountCreate).not.toHaveBeenCalled();
  });

  it('creates verified ADMIN owner with Better Auth salted scrypt password hash (never plaintext)', async () => {
    const mock = createMockDb({ existingUser: null, existingCredId: null });
    const rawPass = 'UniqueTestOwnerPass!2026';

    const res = await provisionOwnerAccount({
      ownerEmail: 'Owner@Offhour.Test',
      password: rawPass,
      mode: 'apply',
      prisma: mock.db,
    });

    expect(res).toEqual({
      mode: 'apply',
      action: 'created',
      role: 'ADMIN',
      emailVerified: true,
      credentialLinked: true,
      dbWrites: 2,
    });

    expect(mock.userCreate).toHaveBeenCalledWith({
      data: {
        email: 'owner@offhour.test',
        name: 'OFFHOUR Owner',
        role: 'ADMIN',
        emailVerified: true,
      },
      select: { id: true },
    });

    const createdCred = mock.accountCreate.mock.calls[0]?.[0] as {
      data: { password: string; providerId: string };
    };
    expect(createdCred.data.providerId).toBe('credential');
    expect(createdCred.data.password).not.toBe(rawPass);
    expect(createdCred.data.password.includes(':')).toBe(true);
    expect(await verifyPassword({ hash: createdCred.data.password, password: rawPass })).toBe(true);
    expect(await verifyPassword({ hash: createdCred.data.password, password: 'wrong' })).toBe(false);
  });

  it('updates ONLY matching existing owner account and its credential row idempotently', async () => {
    const mock = createMockDb({
      existingUser: { id: 'existing-owner', email: 'owner@offhour.test', role: 'CUSTOMER', emailVerified: false },
      existingCredId: 'existing-cred',
    });

    const res = await provisionOwnerAccount({
      ownerEmail: 'OWNER@offhour.test',
      password: 'AnotherUniqueOwnerPass!2026',
      mode: 'apply',
      prisma: mock.db,
    });

    expect(res).toEqual({
      mode: 'apply',
      action: 'updated_credential',
      role: 'ADMIN',
      emailVerified: true,
      credentialLinked: true,
      dbWrites: 2,
    });
    expect(mock.userUpdate).toHaveBeenCalledWith({
      where: { id: 'existing-owner' },
      data: { role: 'ADMIN', emailVerified: true },
      select: { id: true },
    });
    expect(mock.accountUpdate).toHaveBeenCalledTimes(1);
    expect(mock.userCreate).not.toHaveBeenCalled();
  });
});
