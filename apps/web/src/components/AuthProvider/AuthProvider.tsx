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
import type { AuthUser } from '@offhour/shared';
import {
  ApiError,
  getCurrentSession,
  signInWithEmail,
  signOut as apiSignOut,
  signUpWithEmail,
  type SignInInput,
  type SignUpInput,
} from '@/lib/api';

interface AuthContextValue {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
  refreshSession: () => Promise<AuthUser | null>;
  signIn: (input: SignInInput) => Promise<AuthUser>;
  signUp: (input: SignUpInput) => Promise<AuthUser>;
  signOut: () => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const FOCUS_REFRESH_THROTTLE_MS = 15_000;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const lastCheckRef = useRef<number>(0);

  const refreshSession = useCallback(async (): Promise<AuthUser | null> => {
    lastCheckRef.current = Date.now();
    try {
      const session = await getCurrentSession();
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      setError(null);
      return nextUser;
    } catch (err) {
      // If session expired/unauthorized, treat cleanly as logged out
      if (err instanceof ApiError && err.status === 401) {
        setUser(null);
        setError(null);
        return null;
      }
      setUser(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to verify your session right now.'
      );
      return null;
    } finally {
      setIsLoading(false);
    }
  }, []);

  // Fetch current session on startup
  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  // Re-validate cookie session on window focus so expired/revoked sessions clear promptly
  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastCheckRef.current < FOCUS_REFRESH_THROTTLE_MS) return;
      void refreshSession();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refreshSession]);

  const signIn = useCallback(
    async (input: SignInInput): Promise<AuthUser> => {
      setError(null);
      await signInWithEmail({
        email: input.email.trim(),
        password: input.password,
      });
      const nextUser = await refreshSession();
      if (!nextUser) {
        const err = new Error('Signed in, but your session could not be loaded.');
        setError(err.message);
        throw err;
      }
      return nextUser;
    },
    [refreshSession]
  );

  const signUp = useCallback(
    async (input: SignUpInput): Promise<AuthUser> => {
      setError(null);
      await signUpWithEmail({
        name: input.name.trim(),
        email: input.email.trim(),
        password: input.password,
      });
      const nextUser = await refreshSession();
      if (!nextUser) {
        const err = new Error('Account created, but your session could not be loaded.');
        setError(err.message);
        throw err;
      }
      return nextUser;
    },
    [refreshSession]
  );

  const signOut = useCallback(async (): Promise<void> => {
    setError(null);
    try {
      await apiSignOut();
    } catch (err) {
      // Session may already be expired server-side; still clear local auth state cleanly
      if (!(err instanceof ApiError && err.status === 401)) {
        setError(err instanceof Error ? err.message : 'Unable to sign out right now.');
      }
    } finally {
      setUser(null);
      await refreshSession();
    }
  }, [refreshSession]);

  const clearError = useCallback(() => setError(null), []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      isLoading,
      isAuthenticated: user !== null,
      error,
      refreshSession,
      signIn,
      signUp,
      signOut,
      clearError,
    }),
    [user, isLoading, error, refreshSession, signIn, signUp, signOut, clearError]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}
