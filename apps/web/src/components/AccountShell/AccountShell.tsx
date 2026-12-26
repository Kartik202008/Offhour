'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Heart, LogOut, MapPin, Package, ShieldCheck, Ticket, User } from 'lucide-react';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import styles from './AccountShell.module.css';

interface AccountShellProps {
  children: ReactNode;
}

export function AccountShell({ children }: AccountShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthenticated, isLoading, signOut } = useAuth();
  const [signingOut, setSigningOut] = useState(false);
  const signingOutRef = useRef(false);

  useEffect(() => {
    if (signingOutRef.current) return;
    if (!isLoading && !isAuthenticated) {
      const target = pathname && pathname.startsWith('/account') ? pathname : '/account';
      router.replace(`/login?next=${encodeURIComponent(target)}`);
    }
  }, [isLoading, isAuthenticated, pathname, router]);

  const handleSignOut = async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    try {
      await signOut();
      router.replace('/');
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  if (isLoading || !isAuthenticated || !user) {
    return (
      <main className={styles.page}>
        <div className="container">
          <div className={styles.loadingBox} aria-busy="true" aria-live="polite">
            <span className="eyebrow">Member Account</span>
            <p className={styles.loadingText}>Verifying your session…</p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={styles.page}>
      <div className="container">
        <div className={styles.layout}>
          <aside className={styles.sidebar} aria-label="Account navigation">
            <div className={styles.identity}>
              <span className="eyebrow">
                {user.role === 'ADMIN' ? 'Administrator' : 'Member Account'}
              </span>
              <h2 className={`display-heading ${styles.memberName}`}>
                {user.name ?? 'OFFHOUR Member'}
              </h2>
              <p className={styles.memberEmail}>{user.email}</p>
            </div>

            <nav className={styles.nav} aria-label="Account sections">
              <Link
                href="/account"
                className={`${styles.navItem} ${pathname === '/account' ? styles.navActive : ''}`}
                aria-current={pathname === '/account' ? 'page' : undefined}
              >
                <User size={15} strokeWidth={1.35} aria-hidden="true" />
                <span>Profile</span>
              </Link>
              <Link
                href="/account/orders"
                className={`${styles.navItem} ${
                  pathname.startsWith('/account/orders') ? styles.navActive : ''
                }`}
                aria-current={pathname.startsWith('/account/orders') ? 'page' : undefined}
              >
                <Package size={15} strokeWidth={1.35} aria-hidden="true" />
                <span>Orders</span>
              </Link>
              <Link
                href="/account/vouchers"
                className={`${styles.navItem} ${
                  pathname.startsWith('/account/vouchers') ? styles.navActive : ''
                }`}
                aria-current={pathname.startsWith('/account/vouchers') ? 'page' : undefined}
              >
                <Ticket size={15} strokeWidth={1.35} aria-hidden="true" />
                <span>Vouchers</span>
              </Link>
              <Link
                href="/account/addresses"
                className={`${styles.navItem} ${
                  pathname.startsWith('/account/addresses') ? styles.navActive : ''
                }`}
                aria-current={pathname.startsWith('/account/addresses') ? 'page' : undefined}
              >
                <MapPin size={15} strokeWidth={1.35} aria-hidden="true" />
                <span>Saved Addresses</span>
              </Link>
              <Link href="/wishlist" className={styles.navItem}>
                <Heart size={15} strokeWidth={1.35} aria-hidden="true" />
                <span>Wishlist</span>
              </Link>
              {user.role === 'ADMIN' && (
                <Link
                  href="/admin"
                  className={`${styles.navItem} ${
                    pathname.startsWith('/admin') ? styles.navActive : ''
                  }`}
                  aria-current={pathname.startsWith('/admin') ? 'page' : undefined}
                >
                  <ShieldCheck size={15} strokeWidth={1.35} aria-hidden="true" />
                  <span>Admin Overview</span>
                </Link>
              )}
            </nav>

            <button
              type="button"
              className={styles.signOutBtn}
              onClick={handleSignOut}
              disabled={signingOut}
            >
              <LogOut size={14} strokeWidth={1.35} aria-hidden="true" />
              <span>{signingOut ? 'Signing Out…' : 'Sign Out'}</span>
            </button>
          </aside>

          <section className={styles.content}>{children}</section>
        </div>
      </div>
    </main>
  );
}
