# OFFHOUR Staging Cron Worker

Lightweight Cloudflare Cron Trigger Worker that calls the Render API's internal job runner directly (`POST ${API_URL}/api/v1/internal/jobs/run`) with the `x-cron-secret` header.

## Important Free-Tier Limitations (Staging Only)

- **Not a 24/7 uptime guarantee:** Periodic cron requests do **not** guarantee continuous availability or SLA.
- **Render Free 750-hour monthly quota:** A single Render Free workspace includes **750 free instance hours/month** (~744 hours exist in a 31-day month). Running more than one active free web service shares that pool and can exhaust it early.
- **Cold-start limitation:** Render Free web services spin down after **15 minutes of inactivity** and take **~50–60 seconds** to wake up. Because Cloudflare Workers `scheduled()` uses a **25-second** fetch timeout here, a tick against a sleeping instance may time out (`TimeoutError`) and recover on a subsequent tick once the service is awake.
- **For real production traffic:** Use an always-on API + dedicated `offhour-worker` process instead of relying on Free-tier cron polling.

## Required Secrets & Configuration

Set `API_URL` to your real Render HTTPS URL in `wrangler.jsonc` (or Dashboard vars), and store the secret via Wrangler:

```bash
pnpm --filter @offhour/cron-worker exec wrangler secret put INTERNAL_CRON_SECRET
```

Use the **exact same** 32+ character random value as `INTERNAL_CRON_SECRET` on Render `offhour-api`. Never commit or log this secret.
