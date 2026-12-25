'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { useState, useEffect } from 'react';
import styles from './Header.module.css';

const NAV_LINKS = [
  { href: '/', label: 'Rail' },
  { href: '/collection', label: 'Collection' },
  { href: '/atelier', label: 'Atelier' },
] as const;

export function Header() {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  const isHomeTop = pathname === '/' && !scrolled;

  return (
    <header className={`${styles.header} ${menuOpen ? styles.openSolid : isHomeTop ? styles.transparent : styles.solid}`}>
      <div className={styles.inner}>
        <nav className={styles.navLeft} aria-label="Primary navigation">
          {NAV_LINKS.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname.startsWith(item.href);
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
          <span className={styles.editionNote}>Edition 01 · INR</span>
          <Link href="/collection" className={styles.indexLink}>
            Archive Index
          </Link>
        </div>

        <button
          type="button"
          className={styles.menuButton}
          onClick={() => setMenuOpen((prev) => !prev)}
          aria-expanded={menuOpen}
          aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
        >
          {menuOpen ? <X size={18} strokeWidth={1.3} /> : <Menu size={18} strokeWidth={1.3} />}
        </button>
      </div>

      {menuOpen && (
        <nav className={styles.mobileDrawer} aria-label="Mobile navigation">
          {NAV_LINKS.map((item) => (
            <Link key={item.href} href={item.href} className={styles.mobileLink}>
              {item.label}
            </Link>
          ))}
          <div className={styles.mobileMeta}>Edition 01 · Local Atelier Archive · INR</div>
        </nav>
      )}
    </header>
  );
}
