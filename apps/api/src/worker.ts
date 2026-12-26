import { db } from './lib/db.js';
import { getEnv, validateEnv } from './lib/env.js';
import { JobRunner } from './lib/jobs.js';
import { NoopNotificationProvider } from './lib/notifications.js';
import { HttpRazorpayClient, type RazorpayClient } from './lib/razorpay.js';

function createRazorpayClientIfConfigured(): RazorpayClient | undefined {
  const env = getEnv();
  if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
    return undefined;
  }
  return new HttpRazorpayClient({
    keyId: env.RAZORPAY_KEY_ID,
    keySecret: env.RAZORPAY_KEY_SECRET,
    webhookSecret: env.RAZORPAY_WEBHOOK_SECRET,
  });
}

async function main(): Promise<void> {
  validateEnv();
  const runner = new JobRunner({
    notificationProvider: new NoopNotificationProvider(),
    razorpayClient: createRazorpayClientIfConfigured(),
    unrefTimers: false,
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(JSON.stringify({ level: 'info', msg: 'worker shutting down', signal }));
    await runner.stop();
    await db.$disconnect();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  runner.start();
}

void main().catch((err) => {
  console.error(
    JSON.stringify({
      level: 'error',
      msg: 'worker fatal startup error',
      error: err instanceof Error ? err.message : 'Unknown error',
    })
  );
  process.exit(1);
});
