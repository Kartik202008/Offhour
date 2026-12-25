'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { usePathname, useRouter } from 'next/navigation';
import type { WishlistItem } from '@offhour/shared';
import {
  ApiError,
  addWishlistItem,
  getWishlist,
  removeWishlistItem,
} from '@/lib/api';
import { sanitizeRedirectPath } from '@/lib/auth-validation';
import { useAuth } from '@/components/AuthProvider/AuthProvider';

interface WishlistContextValue {
  items: WishlistItem[];
  savedProductIds: Set<string>;
  pendingProductIds: Set<string>;
  isLoading: boolean;
  error: string | null;
  refreshWishlist: () => Promise<void>;
  toggleWishlist: (productId: string, returnTo?: string) => Promise<void>;
  removeItem: (productId: string) => Promise<void>;
}

const WishlistContext = createContext<WishlistContextValue | null>(null);

export function WishlistProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { isAuthenticated, isLoading: authLoading, refreshSession } = useAuth();

  const [items, setItems] = useState<WishlistItem[]>([]);
  const [pendingProductIds, setPendingProductIds] = useState<Set<string>>(() => new Set());
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inflightRef = useRef<Set<string>>(new Set());

  const refreshWishlist = useCallback(async () => {
    if (!isAuthenticated) {
      setItems([]);
      setError(null);
      return;
    }

    setIsLoading(true);
    try {
      const res = await getWishlist();
      setItems(res.items);
      setError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setItems([]);
        setError(null);
        await refreshSession();
        return;
      }
      setError(
        err instanceof Error ? err.message : 'Unable to load your wishlist right now.'
      );
    } finally {
      setIsLoading(false);
    }
  }, [isAuthenticated, refreshSession]);

  // Load wishlist once authenticated; clear cleanly on logout
  useEffect(() => {
    if (authLoading) return;
    if (!isAuthenticated) {
      setItems([]);
      setError(null);
      setIsLoading(false);
      return;
    }
    void refreshWishlist();
  }, [authLoading, isAuthenticated, refreshWishlist]);

  const redirectToLogin = useCallback(
    (returnTo?: string) => {
      const safeNext = sanitizeRedirectPath(returnTo ?? pathname, '/collection');
      router.push(`/login?next=${encodeURIComponent(safeNext)}`);
    },
    [pathname, router]
  );

  const setPending = useCallback((productId: string, active: boolean) => {
    setPendingProductIds((prev) => {
      const next = new Set(prev);
      if (active) next.add(productId);
      else next.delete(productId);
      return next;
    });
  }, []);

  const removeItem = useCallback(
    async (productId: string) => {
      if (!isAuthenticated) {
        redirectToLogin('/wishlist');
        return;
      }
      if (inflightRef.current.has(productId)) return;

      inflightRef.current.add(productId);
      setPending(productId, true);
      setError(null);

      try {
        await removeWishlistItem(productId);
        setItems((prev) => prev.filter((item) => item.productId !== productId));
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          await refreshSession();
          redirectToLogin('/wishlist');
          return;
        }
        // If already absent (404), reconcile local state cleanly
        if (err instanceof ApiError && err.status === 404) {
          setItems((prev) => prev.filter((item) => item.productId !== productId));
          return;
        }
        setError(
          err instanceof Error ? err.message : 'Unable to remove this piece right now.'
        );
      } finally {
        inflightRef.current.delete(productId);
        setPending(productId, false);
      }
    },
    [isAuthenticated, redirectToLogin, refreshSession, setPending]
  );

  const toggleWishlist = useCallback(
    async (productId: string, returnTo?: string) => {
      if (authLoading) return;
      if (!isAuthenticated) {
        redirectToLogin(returnTo);
        return;
      }
      if (inflightRef.current.has(productId)) return;

      const currentlySaved = items.some((item) => item.productId === productId);
      if (currentlySaved) {
        await removeItem(productId);
        return;
      }

      inflightRef.current.add(productId);
      setPending(productId, true);
      setError(null);

      try {
        const res = await addWishlistItem({ productId });
        setItems((prev) => {
          if (prev.some((item) => item.productId === res.item.productId)) {
            return prev;
          }
          return [res.item, ...prev];
        });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          await refreshSession();
          redirectToLogin(returnTo);
          return;
        }
        setError(
          err instanceof Error ? err.message : 'Unable to update your wishlist right now.'
        );
      } finally {
        inflightRef.current.delete(productId);
        setPending(productId, false);
      }
    },
    [authLoading, isAuthenticated, items, redirectToLogin, refreshSession, removeItem, setPending]
  );

  const savedProductIds = useMemo(
    () => new Set(items.map((item) => item.productId)),
    [items]
  );

  const value = useMemo<WishlistContextValue>(
    () => ({
      items,
      savedProductIds,
      pendingProductIds,
      isLoading,
      error,
      refreshWishlist,
      toggleWishlist,
      removeItem,
    }),
    [
      items,
      savedProductIds,
      pendingProductIds,
      isLoading,
      error,
      refreshWishlist,
      toggleWishlist,
      removeItem,
    ]
  );

  return <WishlistContext.Provider value={value}>{children}</WishlistContext.Provider>;
}

export function useWishlist(): WishlistContextValue {
  const ctx = useContext(WishlistContext);
  if (!ctx) {
    throw new Error('useWishlist must be used within a WishlistProvider');
  }
  return ctx;
}
