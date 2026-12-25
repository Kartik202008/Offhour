async function getApiHealth() {
  try {
    const res = await fetch(`${process.env.API_URL ?? 'http://localhost:4000'}/health`, {
      cache: 'no-store',
    });
    if (!res.ok) throw new Error('API unhealthy');
    return (await res.json()) as { status: string; service: string; version: string };
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const health = await getApiHealth();

  return (
    <main style={{ fontFamily: 'system-ui, sans-serif', padding: 40, lineHeight: 1.5 }}>
      <h1>OFFHOUR</h1>
      <p>Premium fashion e-commerce platform — Phase 1 scaffold.</p>

      <section style={{ marginTop: 32, border: '1px solid #e5e5e5', padding: 20, borderRadius: 8 }}>
        <h2>API Status</h2>
        {health ? (
          <>
            <p><b>Service:</b> {health.service}</p>
            <p><b>Status:</b> {health.status}</p>
            <p><b>Version:</b> {health.version}</p>
            <p style={{ color: '#16a34a' }}><b>Backend reachable.</b></p>
          </>
        ) : (
          <p style={{ color: '#dc2626' }}><b>Backend not reachable at localhost:4000.</b></p>
        )}
      </section>

      <p style={{ marginTop: 40, fontSize: 14, color: '#666' }}>
        Frontend shell owned by Antigravity. This placeholder will be replaced by the premium UI.
      </p>
    </main>
  );
}
