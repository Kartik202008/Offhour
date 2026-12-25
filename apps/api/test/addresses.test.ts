import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/index.js';
import { prisma, cleanupTestDb } from './setup.js';

function cookieHeaderFrom(headers: Record<string, string | string[] | number | undefined>): string {
  const raw = headers['set-cookie'];
  const list = !raw ? [] : Array.isArray(raw) ? raw : [String(raw)];
  return list.map((c) => c.split(';')[0]).join('; ');
}

const BASE_ADDRESS = {
  label: 'Home',
  recipientName: 'Aria Mehta',
  phone: '+919876543210',
  line1: '14 Pali Hill',
  line2: 'Bandra West',
  city: 'Mumbai',
  state: 'Maharashtra',
  postalCode: '400050',
  country: 'in',
};

describe('Customer Address Management (Subtask 5)', () => {
  let app!: Awaited<ReturnType<typeof buildApp>>;
  let userACookie = '';
  let userBCookie = '';
  let userAId = '';
  let firstAddressId = '';
  let secondAddressId = '';

  beforeAll(async () => {
    await cleanupTestDb();
    app = buildApp();
    await app.ready();

    const aRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: { email: 'addr-a@offhour.test', password: 'PasswordA!1234', name: 'User A' },
    });
    userAId = aRes.json().user.id as string;
    userACookie = cookieHeaderFrom(aRes.headers);

    const bRes = await app.inject({
      method: 'POST',
      url: '/api/auth/sign-up/email',
      headers: { origin: 'http://localhost:3000', 'content-type': 'application/json' },
      payload: { email: 'addr-b@offhour.test', password: 'PasswordB!1234', name: 'User B' },
    });
    userBCookie = cookieHeaderFrom(bRes.headers);
  });

  afterAll(async () => {
    if (app) await app.close();
    await cleanupTestDb();
    await prisma.$disconnect();
  });

  it('rejects unauthenticated access on all address endpoints with 401', async () => {
    const fakeId = '00000000-0000-0000-0000-000000000001';
    const checks = await Promise.all([
      app.inject({ method: 'GET', url: '/api/v1/addresses' }),
      app.inject({ method: 'POST', url: '/api/v1/addresses', payload: BASE_ADDRESS }),
      app.inject({ method: 'PATCH', url: `/api/v1/addresses/${fakeId}`, payload: { city: 'Pune' } }),
      app.inject({ method: 'DELETE', url: `/api/v1/addresses/${fakeId}` }),
    ]);
    for (const res of checks) {
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHORIZED');
    }
  });

  it('automatically marks the first address as default even when isDefault=false', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { ...BASE_ADDRESS, isDefault: false },
    });
    expect(res.statusCode).toBe(201);
    const { address } = res.json();
    expect(address.isDefault).toBe(true);
    expect(address.country).toBe('IN'); // uppercased
    expect(address.userId).toBe(userAId);
    firstAddressId = address.id;
  });

  it('keeps existing default when adding a second non-default address', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: {
        ...BASE_ADDRESS,
        label: 'Studio',
        line1: '22 Kala Ghoda',
        postalCode: '400001',
        isDefault: false,
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().address.isDefault).toBe(false);
    secondAddressId = res.json().address.id;

    const defaults = await prisma.address.count({ where: { userId: userAId, isDefault: true } });
    expect(defaults).toBe(1);
  });

  it('atomically switches default address on POST and PATCH', async () => {
    // Switch default to second address via PATCH
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/addresses/${secondAddressId}`,
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { isDefault: true, city: 'Mumbai South' },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().address.isDefault).toBe(true);
    expect(patchRes.json().address.city).toBe('Mumbai South');

    const firstCheck = await prisma.address.findUnique({ where: { id: firstAddressId } });
    expect(firstCheck?.isDefault).toBe(false);

    // Create a third address as default -> clears second
    const thirdRes = await app.inject({
      method: 'POST',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: {
        ...BASE_ADDRESS,
        label: 'Weekend',
        city: 'Alibaug',
        postalCode: '402201',
        isDefault: true,
      },
    });
    expect(thirdRes.statusCode).toBe(201);
    expect(thirdRes.json().address.isDefault).toBe(true);

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie },
    });
    expect(listRes.statusCode).toBe(200);
    const items = listRes.json().items as Array<{ id: string; isDefault: boolean }>;
    expect(items.length).toBe(3);
    expect(items[0].id).toBe(thirdRes.json().address.id);
    expect(items.filter((a) => a.isDefault).length).toBe(1);
  });

  it('enforces validation and rejects userId spoofing', async () => {
    const spoofRes = await app.inject({
      method: 'POST',
      url: '/api/v1/addresses',
      headers: { cookie: userBCookie, 'content-type': 'application/json' },
      payload: { ...BASE_ADDRESS, userId: userAId },
    });
    expect(spoofRes.statusCode).toBe(400);
    expect(spoofRes.json().error.code).toBe('VALIDATION_ERROR');

    const emptyPatch = await app.inject({
      method: 'PATCH',
      url: `/api/v1/addresses/${firstAddressId}`,
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: {},
    });
    expect(emptyPatch.statusCode).toBe(400);

    const badUuid = await app.inject({
      method: 'DELETE',
      url: '/api/v1/addresses/not-a-uuid',
      headers: { cookie: userACookie },
    });
    expect(badUuid.statusCode).toBe(400);

    const badCountry = await app.inject({
      method: 'POST',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { ...BASE_ADDRESS, country: 'INDIA' },
    });
    expect(badCountry.statusCode).toBe(400);
  });

  it('enforces strict cross-user isolation on GET, PATCH, and DELETE', async () => {
    const listB = await app.inject({
      method: 'GET',
      url: '/api/v1/addresses',
      headers: { cookie: userBCookie },
    });
    expect(listB.statusCode).toBe(200);
    expect(listB.json().items).toEqual([]);

    const patchOther = await app.inject({
      method: 'PATCH',
      url: `/api/v1/addresses/${firstAddressId}`,
      headers: { cookie: userBCookie, 'content-type': 'application/json' },
      payload: { city: 'Hijacked' },
    });
    expect(patchOther.statusCode).toBe(404);
    expect(patchOther.json().error.code).toBe('NOT_FOUND');

    const deleteOther = await app.inject({
      method: 'DELETE',
      url: `/api/v1/addresses/${firstAddressId}`,
      headers: { cookie: userBCookie },
    });
    expect(deleteOther.statusCode).toBe(404);
    expect(deleteOther.json().error.code).toBe('NOT_FOUND');

    // Verify User A's address is untouched
    const intact = await prisma.address.findUnique({ where: { id: firstAddressId } });
    expect(intact?.city).toBe('Mumbai');
  });

  it('promotes the most recent remaining address when deleting the default', async () => {
    const before = await app.inject({
      method: 'GET',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie },
    });
    const currentDefaultId = before.json().items[0].id as string;

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/addresses/${currentDefaultId}`,
      headers: { cookie: userACookie },
    });
    expect(delRes.statusCode).toBe(204);

    const after = await app.inject({
      method: 'GET',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie },
    });
    const items = after.json().items as Array<{ id: string; isDefault: boolean }>;
    expect(items.length).toBe(2);
    expect(items.filter((a) => a.isDefault).length).toBe(1);
  });

  it('prevents PATCH isDefault=false from leaving zero defaults when other addresses exist or when sole address', async () => {
    // User A currently has 2 addresses, 1 default
    const before = await app.inject({
      method: 'GET',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie },
    });
    const defaultId = before.json().items[0].id as string;

    const unsetRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/addresses/${defaultId}`,
      headers: { cookie: userACookie, 'content-type': 'application/json' },
      payload: { isDefault: false },
    });
    expect(unsetRes.statusCode).toBe(200);
    expect(unsetRes.json().address.isDefault).toBe(false);

    const after = await app.inject({
      method: 'GET',
      url: '/api/v1/addresses',
      headers: { cookie: userACookie },
    });
    const items = after.json().items as Array<{ id: string; isDefault: boolean }>;
    expect(items.filter((a) => a.isDefault).length).toBe(1);
    expect(items.find((a) => a.isDefault)?.id).not.toBe(defaultId);

    // User B creates sole address and tries PATCH { isDefault: false } -> stays default
    const soleCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/addresses',
      headers: { cookie: userBCookie, 'content-type': 'application/json' },
      payload: BASE_ADDRESS,
    });
    const soleId = soleCreate.json().address.id as string;

    const soleUnset = await app.inject({
      method: 'PATCH',
      url: `/api/v1/addresses/${soleId}`,
      headers: { cookie: userBCookie, 'content-type': 'application/json' },
      payload: { isDefault: false },
    });
    expect(soleUnset.statusCode).toBe(200);
    expect(soleUnset.json().address.isDefault).toBe(true);
  });

  it('enforces partial unique index at DB level and handles concurrent default creation and switching safely', async () => {
    // 1. Direct DB duplicate isDefault=true must fail with unique violation (P2002)
    await expect(
      prisma.address.create({
        data: {
          userId: userAId,
          recipientName: 'Dup',
          phone: '+919999999999',
          line1: 'Dup St',
          city: 'Mumbai',
          state: 'MH',
          postalCode: '400001',
          country: 'IN',
          isDefault: true,
        },
      })
    ).rejects.toMatchObject({ code: 'P2002' });

    // 2. Simultaneous default-address POSTs (5 concurrent requests)
    const createResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        app.inject({
          method: 'POST',
          url: '/api/v1/addresses',
          headers: { cookie: userACookie, 'content-type': 'application/json' },
          payload: {
            ...BASE_ADDRESS,
            label: `Concurrent ${idx}`,
            line1: `${idx + 1} Race Road`,
            isDefault: true,
          },
        })
      )
    );
    for (const res of createResults) {
      expect(res.statusCode).toBe(201);
    }
    const postDefaultCount = await prisma.address.count({
      where: { userId: userAId, isDefault: true },
    });
    expect(postDefaultCount).toBe(1);

    // 3. Simultaneous default-address PATCH switches (3 concurrent requests)
    const ids = createResults.slice(0, 3).map((r) => r.json().address.id as string);
    const patchResults = await Promise.all(
      ids.map((id) =>
        app.inject({
          method: 'PATCH',
          url: `/api/v1/addresses/${id}`,
          headers: { cookie: userACookie, 'content-type': 'application/json' },
          payload: { isDefault: true },
        })
      )
    );
    for (const res of patchResults) {
      expect(res.statusCode).toBe(200);
    }
    const patchDefaultCount = await prisma.address.count({
      where: { userId: userAId, isDefault: true },
    });
    expect(patchDefaultCount).toBe(1);
  });
});
