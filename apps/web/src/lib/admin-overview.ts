import type { AdminOverviewResponse, AuthUser } from '@offhour/shared';

export type AdminAccessState = 'loading' | 'unauthenticated' | 'forbidden' | 'authorized';

export function classifyAdminAccess(params: {
  isLoading: boolean;
  isAuthenticated: boolean;
  user: Pick<AuthUser, 'role' | 'emailVerified' | 'isAdminAuthorized'> | null;
}): AdminAccessState {
  if (params.isLoading) return 'loading';
  if (!params.isAuthenticated || !params.user) return 'unauthenticated';
  if (params.user.role !== 'ADMIN' || !params.user.emailVerified || params.user.isAdminAuthorized !== true) {
    return 'forbidden';
  }
  return 'authorized';
}

export function isCatalogEmpty(overview: AdminOverviewResponse): boolean {
  return (
    overview.catalog.categories === 0 &&
    overview.catalog.productsTotal === 0 &&
    overview.catalog.variantsTotal === 0
  );
}

export function computeSharePercent(part: number, total: number): number | null {
  if (!Number.isFinite(part) || !Number.isFinite(total) || total <= 0) {
    return null;
  }
  const clamped = Math.max(0, Math.min(part, total));
  return Math.round((clamped / total) * 100);
}

export function formatSnapshotTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('en-IN', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return iso;
  }
}
