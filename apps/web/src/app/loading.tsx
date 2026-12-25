import styles from './loading.module.css';

export default function Loading() {
  return (
    <main className={styles.page} aria-busy="true" aria-live="polite">
      <div className={styles.inner}>
        <span className="eyebrow">OFFHOUR · Archive</span>
        <div className={styles.bar} aria-hidden="true" />
        <p className={styles.copy}>Preparing the studio view…</p>
      </div>
    </main>
  );
}
