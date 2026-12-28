export interface CronWorkerEnv {
  API_URL: string;
  INTERNAL_CRON_SECRET: string;
}

export interface CronRunResult {
  ok: boolean;
  status: number;
  durationMs: number;
  error?: string;
}

export async function triggerInternalJobs(
  env: CronWorkerEnv,
  fetchFn: typeof fetch = fetch
): Promise<CronRunResult> {
  const start = Date.now();
  if (!env.API_URL || !env.INTERNAL_CRON_SECRET || env.INTERNAL_CRON_SECRET.length < 32) {
    return {
      ok: false,
      status: 0,
      durationMs: Date.now() - start,
      error: 'Missing or invalid cron configuration',
    };
  }

  const targetUrl = `${env.API_URL.replace(/\/$/, '')}/api/v1/internal/jobs/run`;

  try {
    const res = await fetchFn(targetUrl, {
      method: 'POST',
      headers: {
        'x-cron-secret': env.INTERNAL_CRON_SECRET,
      },
      signal: AbortSignal.timeout(25_000),
    });

    const durationMs = Date.now() - start;
    // Never log secrets, response bodies, or headers
    console.log(
      JSON.stringify({
        level: res.ok ? 'info' : 'warn',
        msg: 'offhour cron tick completed',
        status: res.status,
        durationMs,
      })
    );

    return { ok: res.ok, status: res.status, durationMs };
  } catch (err) {
    const durationMs = Date.now() - start;
    const error = err instanceof Error ? err.name : 'FetchError';
    console.error(
      JSON.stringify({
        level: 'error',
        msg: 'offhour cron tick failed',
        error,
        durationMs,
      })
    );
    return { ok: false, status: 0, durationMs, error };
  }
}

export default {
  async scheduled(
    _event: ScheduledEvent,
    env: CronWorkerEnv,
    ctx: ExecutionContext
  ): Promise<void> {
    ctx.waitUntil(triggerInternalJobs(env));
  },
};
