import Link from 'next/link';
import { ATELIER_SPACE_IMAGE } from '@/lib/imagery';
import styles from './page.module.css';

export const metadata = {
  title: 'Atelier — OFFHOUR',
  description: 'Craftsmanship, natural fibers, and architectural calm at OFFHOUR.',
};

const PILLARS = [
  {
    index: '01',
    title: 'Material Discipline',
    body: 'We begin at the loom. Heavy combed organic Oxford cotton, cavalry cotton twill, 18-momme Grade-6A mulberry silk, and aniline calfskin chosen for how they age over years rather than seasons.',
  },
  {
    index: '02',
    title: 'Architectural Drape',
    body: 'Garments are cut with generous internal ease so weight hangs cleanly from the shoulder and waist. Nothing pulls, shines synthetically, or asks for attention.',
  },
  {
    index: '03',
    title: 'Small Archive Runs',
    body: 'Edition 01 is intentionally edited to five foundational pieces. Every SKU and stock count visible on this site maps directly to our live inventory backend.',
  },
];

export default function AtelierPage() {
  return (
    <main className={styles.page}>
      <div className="container">
        <header className={styles.header}>
          <span className="eyebrow">The Atelier · Philosophy</span>
          <h1 className={`display-heading ${styles.title}`}>
            Designed for the calm
            <br />
            <em>between moments.</em>
          </h1>
          <p className={styles.lead}>
            OFFHOUR is a quiet-luxury wardrobe study built around restraint, tactile
            natural textiles, and honest digital presentation.
          </p>
        </header>

        <div className={styles.heroImageWrap}>
          <img
            src={ATELIER_SPACE_IMAGE}
            alt="Interior of the OFFHOUR atelier with plaster walls, travertine stone, and suspended brass garment rail"
            className={styles.heroImg}
          />
        </div>

        <section className={styles.pillars} aria-label="Atelier principles">
          {PILLARS.map((pillar) => (
            <article key={pillar.index} className={styles.pillar}>
              <span className="eyebrow tabular-nums">{pillar.index}</span>
              <h2 className={`display-heading ${styles.pillarTitle}`}>{pillar.title}</h2>
              <p className={styles.pillarBody}>{pillar.body}</p>
            </article>
          ))}
        </section>

        <section className={styles.splitNote}>
          <div className={styles.noteLeft}>
            <span className="eyebrow">Private Rail &amp; Digital Release</span>
            <h2 className={`display-heading ${styles.noteTitle}`}>
              Experience the archive directly.
            </h2>
          </div>
          <div className={styles.noteRight}>
            <p className={styles.noteBody}>
              Phase 1 presents the complete Edition 01 catalog on an interactive 3D
              garment rail wired to our live local API. Customer accounts, saved bags,
              and verified INR checkout through Razorpay follow in Phases 2 and 3.
            </p>
            <div className={styles.noteActions}>
              <Link href="/" className={styles.primaryCta}>
                Open Interactive Rail
              </Link>
              <Link href="/collection" className={styles.secondaryCta}>
                Browse Collection
              </Link>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
