import { describe, expect, it, vi } from 'vitest';
import { triggerInternalJobs } from '../src/index.js';

const SECRET = 'd'.repeat(40);

describe('OFFHOUR Cloudflare Cron Worker', () => {
  it('calls Render API internal jobs endpoint directly with x-cron-secret header', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const res = await triggerInternalJobs(
      { API_URL: 'https://offhour-api.onrender.com/', INTERNAL_CRON_SECRET: SECRET },
      fetchMock as unknown as typeof fetch
    );

    expect(res.ok).toBe(true);
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://offhour-api.onrender.com/api/v1/internal/jobs/run');
    expect(url).not.toContain(SECRET);
    expect((init.headers as Record<string, string>)['x-cron-secret']).toBe(SECRET);
    expect(init.method).toBe('POST');
  });

  it('refuses to call upstream when secret is missing or shorter than 32 chars', async () => {
    const fetchMock = vi.fn();
    const res = await triggerInternalJobs(
      { API_URL: 'https://offhour-api.onrender.com', INTERNAL_CRON_SECRET: 'short' },
      fetchMock as unknown as typeof fetch
    );
    expect(res.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('handles timeout/network errors gracefully without throwing', async () => {
    const fetchMock = vi.fn(async () => {
      const err = new Error('aborted');
      err.name = 'TimeoutError';
      throw err;
    });
    const res = await triggerInternalJobs(
      { API_URL: 'https://offhour-api.onrender.com', INTERNAL_CRON_SECRET: SECRET },
      fetchMock as unknown as typeof fetch
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(0);
    expect(res.error).toBe('TimeoutError');
  });

  it('treats HTTP 207 Multi-Status partial job failures as ok: false', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 207 }));
    const res = await triggerInternalJobs(
      { API_URL: 'https://offhour-api.onrender.com', INTERNAL_CRON_SECRET: SECRET },
      fetchMock as unknown as typeof fetch
    );
    expect(res.ok).toBe(false);
    expect(res.status).toBe(207);
  });
});
