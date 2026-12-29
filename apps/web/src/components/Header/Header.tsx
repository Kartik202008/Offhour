'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { Menu, Search, X } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { useAuth } from '@/components/AuthProvider/AuthProvider';
import { useWishlist } from '@/components/WishlistProvider/WishlistProvider';
import { useCart } from '@/components/CartProvider/CartProvider';
import { SearchOverlay } from '@/components/SearchOverlay/SearchOverlay';
import styles from './Header.module.css';

const NAV_LINKS = [
  { href: '/', label: 'Rail' },
  { href: '/collection', label: 'Collection' },
  { href: '/atelier', label: 'Atelier' },
] as const;

export function Header() {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthenticated, isLoading, signOut } = useAuth();
  const { items: wishlistItems } = useWishlist();
  const { itemCount: bagCount } = useCart();

  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const accountWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
    setAccountOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!accountOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountOpen(false);
    };
    const onClickOutside = (e: MouseEvent) => {
      if (accountWrapRef.current && !accountWrapRef.current.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('mousedown', onClickOutside);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('mousedown', onClickOutside);
    };
  }, [accountOpen]);

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await signOut();
      setAccountOpen(false);
      setMenuOpen(false);
      router.push('/');
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  };

  const isHomeTop = pathname === '/' && !scrolled;

  return (
    <header
      className={`${styles.header} ${
        menuOpen ? styles.openSolid : isHomeTop ? styles.transparent : styles.solid
      }`}
    >
      <div className={styles.inner}>
        <nav className={styles.navLeft} aria-label="Primary navigation">
          {NAV_LINKS.map((item) => {
            const active =
              item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`${styles.navLink} ${active ? styles.active : ''}`}
                aria-current={active ? 'page' : undefined}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>

        <Link href="/" className={styles.wordmark} aria-label="OFFHOUR home">
          OFFHOUR
        </Link>

        <div className={styles.metaRight}>
          <button
            type="button"
            className={styles.navLink}
            aria-label="Search catalog"
            aria-haspopup="dialog"
            aria-expanded={searchOpen}
            onClick={() => setSearchOpen(true)}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
          >
            <Search size={14} strokeWidth={1.5} aria-hidden="true" />
            <span>Search</span>
          </button>

          <Link
            href="/cart"
            className={`${styles.navLink} ${pathname === '/cart' ? styles.active : ''}`}
            aria-current={pathname === '/cart' ? 'page' : undefined}
          >
            Bag{isAuthenticated && bagCount > 0 ? ` (${bagCount})` : ''}
          </Link>

          <Link
            href="/wishlist"
            className={`${styles.navLink} ${pathname === '/wishlist' ? styles.active : ''}`}
            aria-current={pathname === '/wishlist' ? 'page' : undefined}
          >
            Wishlist{isAuthenticated && wishlistItems.length > 0 ? ` (${wishlistItems.length})` : ''}
          </Link>

          {isLoading ? (
            <span className={styles.authPlaceholder} aria-hidden="true">
              Sign In
            </span>
          ) : isAuthenticated && user ? (
            <div ref={accountWrapRef} className={styles.accountGroup}>
              <button
                type="button"
                className={styles.indexLink}
                aria-expanded={accountOpen}
                aria-controls="header-account-panel"
                onClick={() => setAccountOpen((prev) => !prev)}
              >
                Account
              </button>

              <button
                type="button"
                className={styles.navLink}
                onClick={handleSignOut}
                disabled={signingOut}
              >
                {signingOut ? 'Signing Out…' : 'Sign Out'}
              </button>

              {accountOpen && (
                <div
                  id="header-account-panel"
                  className={styles.accountPopover}
                  role="region"
                  aria-label="Account summary"
                >
                  <span className="eyebrow">
                    {user.isAdminAuthorized === true ? 'Administrator' : 'Member'}
                  </span>
                  <p className={styles.accountName}>{user.name ?? 'OFFHOUR Member'}</p>
                  <p className={styles.accountEmail}>{user.email}</p>
                  <Link href="/account" className={styles.accountLinkRow}>
                    Profile &amp; Account
                  </Link>
                  <Link href="/account/orders" className={styles.accountLinkRow}>
                    Orders &amp; Tracking
                  </Link>
                  <Link href="/account/vouchers" className={styles.accountLinkRow}>
                    Reward Vouchers
                  </Link>
                  <Link href="/account/addresses" className={styles.accountLinkRow}>
                    Saved Addresses
                  </Link>
                  <Link href="/wishlist" className={styles.accountLinkRow}>
                    Saved Wishlist ({wishlistItems.length})
                  </Link>
                  {user.isAdminAuthorized === true && (
                    <Link href="/admin" className={styles.accountLinkRow}>
                      Admin Overview
                    </Link>
                  )}
                  <button
                    type="button"
                    className={styles.popoverSignOut}
                    onClick={handleSignOut}
                    disabled={signingOut}
                  >
                    {signingOut ? 'Signing Out…' : 'Sign Out'}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <Link
              href="/login"
              className={`${styles.indexLink} ${pathname === '/login' ? styles.activeAuth : ''}`}
            >
              Sign In
            </Link>
          )}
        </div>

        <button
          ref={menuButtonRef}
          type="button"
          className={styles.menuButton}
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-controls="mobile-navigation-drawer"
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        >
          {menuOpen ? <X size={18} strokeWidth={1.3} /> : <Menu size={18} strokeWidth={1.3} />}
        </button>
      </div>

      {menuOpen && (
        <nav
          id="mobile-navigation-drawer"
          className={styles.mobileDrawer}
          aria-label="Mobile navigation"
        >
          {NAV_LINKS.map((item) => (
            <Link key={item.href} href={item.href} className={styles.mobileLink}>
              {item.label}
            </Link>
          ))}
          <button
            type="button"
            className={styles.mobileLink}
            onClick={() => {
              setMenuOpen(false);
              setSearchOpen(true);
            }}
            style={{ background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer', width: '100%' }}
          >
            Search
          </button>
          <Link href="/cart" className={styles.mobileLink}>
            Bag{isAuthenticated && bagCount > 0 ? ` (${bagCount})` : ''}
          </Link>
          <Link href="/wishlist" className={styles.mobileLink}>
            Wishlist{isAuthenticated && wishlistItems.length > 0 ? ` (${wishlistItems.length})` : ''}
          </Link>

          <div className={styles.mobileAuthBlock}>
            {isAuthenticated && user ? (
              <>
                <span className="eyebrow">
                  Account · {user.isAdminAuthorized === true ? 'Administrator' : 'Member'}
                </span>
                <p className={styles.mobileUserEmail}>{user.email}</p>
                <div className={styles.mobileAccountLinks}>
                  <Link href="/account" className={styles.accountLinkRow}>
                    Profile
                  </Link>
                  <Link href="/account/orders" className={styles.accountLinkRow}>
                    Orders
                  </Link>
                  <Link href="/account/addresses" className={styles.accountLinkRow}>
                    Saved Addresses
                  </Link>
                  {user.isAdminAuthorized === true && (
                    <Link href="/admin" className={styles.accountLinkRow}>
                      Admin Overview
                    </Link>
                  )}
                </div>
                <button
                  type="button"
                  className={styles.mobileSignOut}
                  onClick={handleSignOut}
                  disabled={signingOut}
                >
                  {signingOut ? 'Signing Out…' : 'Sign Out'}
                </button>
              </>
            ) : (
              <Link href="/login" className={styles.mobileLink}>
                Sign In
              </Link>
            )}
          </div>

          <div className={styles.mobileMeta}>Edition 01 · Local Atelier Archive · INR</div>
        </nav>
      )}
      <SearchOverlay open={searchOpen} onClose={() => setSearchOpen(false)} />
    </header>
  );
}
