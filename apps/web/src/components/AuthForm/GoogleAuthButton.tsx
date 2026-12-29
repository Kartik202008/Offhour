'use client';

import { useEffect, useState } from 'react';
import { ApiError, getAuthProviders, signInWithGoogle } from '@/lib/api';
import { isGoogleAuthAvailable } from '@/lib/auth-validation';
import styles from './AuthForm.module.css';

export function useGoogleAuthEnabled(): boolean {
  const [googleEnabled, setGoogleEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    getAuthProviders()
      .then((status) => {
        if (active) {
          setGoogleEnabled(isGoogleAuthAvailable(status));
        }
      })
      .catch(() => {
        if (active) {
          setGoogleEnabled(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return googleEnabled;
}

export function GoogleAuthButton({
  callbackURL = '/',
  onError,
}: {
  callbackURL?: string;
  onError: (msg: string) => void;
}) {
  const [loading, setLoading] = useState(false);

  const handleGoogle = async () => {
    setLoading(true);
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : '';
      const absoluteCallback = callbackURL.startsWith('http')
        ? callbackURL
        : `${origin}${callbackURL}`;
      const errorCallback = origin ? `${origin}/login` : undefined;
      const res = await signInWithGoogle(absoluteCallback, errorCallback);
      if (res?.url) {
        window.location.assign(res.url);
        return;
      }
      onError('Google sign-in is not configured yet. Please contact the administrator.');
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.status === 404 || err.status === 400 || err.status === 501) {
          onError(
            'Google sign-in is not enabled on the server yet (missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).'
          );
        } else {
          onError(err.message);
        }
      } else {
        onError('Unable to start Google sign-in right now.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={() => void handleGoogle()}
      className={styles.googleBtn}
      disabled={loading}
    >
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.52 12.27c0-.85-.08-1.68-.22-2.48H12v4.69h6.46a5.52 5.52 0 0 1-2.4 3.62v3h3.88c2.27-2.09 3.58-5.17 3.58-8.83z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.95-1.07 7.94-2.9l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.76-2.11-6.7-4.95H1.29v3.1A12 12 0 0 0 12 24z"
        />
        <path
          fill="#FBBC05"
          d="M5.3 14.3a7.2 7.2 0 0 1 0-4.6V6.6H1.29a12 12 0 0 0 0 10.8l4.01-3.1z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.76 0 3.34.6 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.6L5.3 9.7c.94-2.84 3.58-4.95 6.7-4.95z"
        />
      </svg>
      <span>{loading ? 'Connecting to Google…' : 'Continue with Google'}</span>
    </button>
  );
}
