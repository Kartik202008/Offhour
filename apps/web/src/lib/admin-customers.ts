import type { AdminCustomerQuery } from '@offhour/shared';

export function buildAdminCustomersQuery(query: Partial<AdminCustomerQuery> = {}): {
  page: number;
  pageSize: number;
  search?: string;
  verified?: 'true' | 'false';
} {
  const page = Number.isInteger(query.page) && (query.page ?? 0) >= 1 ? (query.page as number) : 1;
  const rawSize = query.pageSize ?? 20;
  const pageSize = Math.min(100, Math.max(1, Number.isInteger(rawSize) ? rawSize : 20));
  const search = query.search?.trim() || undefined;
  const verified = query.verified === 'true' || query.verified === 'false' ? query.verified : undefined;

  return {
    page,
    pageSize,
    ...(search ? { search } : {}),
    ...(verified ? { verified } : {}),
  };
}

export function formatAccountStatus(emailVerified: boolean): string {
  return emailVerified ? 'Verified' : 'Unverified';
}

export function formatAuthProviders(providers: string[]): string {
  if (providers.length === 0) return '—';
  return providers
    .map((p) => {
      if (p === 'google') return 'Google';
      if (p === 'credential') return 'Email & Password';
      return p;
    })
    .join(', ');
}
