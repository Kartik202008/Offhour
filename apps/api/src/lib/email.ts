import { getEnv } from './env.js';

export type EmailProvider = 'brevo' | 'resend' | 'hook' | 'unconfigured';

export function isBrevoConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.BREVO_API_KEY && env.BREVO_FROM_EMAIL);
}

export function isResendConfigured(): boolean {
  const env = getEnv();
  return Boolean(env.RESEND_API_KEY && env.EMAIL_FROM);
}

export function isTransactionalEmailConfigured(): boolean {
  return isBrevoConfigured() || isResendConfigured();
}

export interface SendTransactionalEmailParams {
  to: string;
  subject: string;
  html: string;
  purpose: 'password reset' | 'verification' | 'order notification';
  timeoutMs?: number;
}

export interface SendTransactionalEmailResult {
  sent: boolean;
  provider: Exclude<EmailProvider, 'hook'>;
  providerMessageId?: string;
}

export const ORDER_NOTIFICATION_TIMEOUT_MS = 3_500;
const DEFAULT_EMAIL_TIMEOUT_MS = 10_000;

export async function sendTransactionalEmail(
  params: SendTransactionalEmailParams
): Promise<SendTransactionalEmailResult> {
  const env = getEnv();
  const timeoutMs =
    params.timeoutMs ??
    (params.purpose === 'order notification'
      ? ORDER_NOTIFICATION_TIMEOUT_MS
      : DEFAULT_EMAIL_TIMEOUT_MS);

  // Primary: Brevo HTTP API
  if (env.BREVO_API_KEY && env.BREVO_FROM_EMAIL) {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': env.BREVO_API_KEY,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        sender: {
          email: env.BREVO_FROM_EMAIL,
          name: env.BREVO_FROM_NAME?.trim() || 'OFFHOUR',
        },
        to: [{ email: params.to }],
        subject: params.subject,
        htmlContent: params.html,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Email provider rejected ${params.purpose} request (${res.status})`);
    }

    let providerMessageId: string | undefined;
    try {
      const body = (await res.json()) as { messageId?: unknown };
      if (typeof body.messageId === 'string' && body.messageId.trim()) {
        providerMessageId = body.messageId.trim();
      }
    } catch {
      // Provider accepted with 2xx without JSON body
    }

    return { sent: true, provider: 'brevo', providerMessageId };
  }

  // Fallback: Resend HTTP API
  if (env.RESEND_API_KEY && env.EMAIL_FROM) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [params.to],
        subject: params.subject,
        html: params.html,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Email provider rejected ${params.purpose} request (${res.status})`);
    }

    let providerMessageId: string | undefined;
    try {
      const body = (await res.json()) as { id?: unknown };
      if (typeof body.id === 'string' && body.id.trim()) {
        providerMessageId = body.id.trim();
      }
    } catch {
      // Provider accepted with 2xx without JSON body
    }

    return { sent: true, provider: 'resend', providerMessageId };
  }

  // Never log tokens, URLs, passwords, recipient emails, or API keys!
  console.warn(
    JSON.stringify({
      level: 'warn',
      msg: `${params.purpose} email skipped: no transactional email provider configured`,
    })
  );
  return { sent: false, provider: 'unconfigured' };
}

export interface SendResetPasswordEmailParams {
  to: string;
  name?: string | null;
  resetUrl: string;
}

type ResetEmailHook = (params: SendResetPasswordEmailParams) => Promise<void>;

let testHook: ResetEmailHook | null = null;

/**
 * Allows integration tests to capture password-reset emails deterministically
 * without logging tokens or requiring live SMTP/Brevo/Resend credentials.
 */
export function setResetPasswordEmailHook(hook: ResetEmailHook | null): void {
  testHook = hook;
}

export async function sendPasswordResetEmail(
  params: SendResetPasswordEmailParams
): Promise<{ sent: boolean; provider: EmailProvider }> {
  if (testHook) {
    await testHook(params);
    return { sent: true, provider: 'hook' };
  }

  const safeName = (params.name?.trim() || 'there').replace(/[<>&"']/g, '');
  const html = `
    <div style="font-family: Georgia, serif; color: #141210; max-width: 520px; margin: 0 auto; padding: 24px;">
      <p style="letter-spacing: 0.28em; font-size: 13px; text-transform: uppercase;">OFFHOUR</p>
      <h1 style="font-weight: 300; font-size: 28px; margin: 16px 0 12px;">Reset your password</h1>
      <p style="font-family: -apple-system, sans-serif; font-size: 14px; line-height: 1.6; color: #4e4740;">
        Hello ${safeName},<br/>
        We received a request to reset your OFFHOUR account password. Use the button below to choose a new password. This link expires in 1 hour.
      </p>
      <p style="margin: 24px 0;">
        <a href="${params.resetUrl}" style="display:inline-block;padding:12px 22px;background:#141210;color:#f7f4ee;text-decoration:none;font-family:-apple-system,sans-serif;font-size:12px;letter-spacing:0.16em;text-transform:uppercase;">
          Reset Password
        </a>
      </p>
      <p style="font-family: -apple-system, sans-serif; font-size: 12px; color: #766d63;">
        If you did not request this, you can safely ignore this email.
      </p>
    </div>
  `;

  const res = await sendTransactionalEmail({
    to: params.to,
    subject: 'Reset your OFFHOUR password',
    html,
    purpose: 'password reset',
  });
  return { sent: res.sent, provider: res.provider };
}

export interface SendVerificationEmailParams {
  to: string;
  name?: string | null;
  verificationUrl: string;
}

type VerificationEmailHook = (params: SendVerificationEmailParams) => Promise<void>;

let verificationTestHook: VerificationEmailHook | null = null;

/**
 * Allows integration tests to capture email-verification links deterministically
 * without logging tokens or requiring live SMTP/Brevo/Resend credentials.
 */
export function setVerificationEmailHook(hook: VerificationEmailHook | null): void {
  verificationTestHook = hook;
}

export async function sendVerificationEmail(
  params: SendVerificationEmailParams
): Promise<{ sent: boolean; provider: EmailProvider }> {
  if (verificationTestHook) {
    await verificationTestHook(params);
    return { sent: true, provider: 'hook' };
  }

  const safeName = (params.name?.trim() || 'there').replace(/[<>&"']/g, '');
  const html = `
    <div style="font-family: Georgia, serif; color: #141210; max-width: 520px; margin: 0 auto; padding: 24px;">
      <p style="letter-spacing: 0.28em; font-size: 13px; text-transform: uppercase;">OFFHOUR</p>
      <h1 style="font-weight: 300; font-size: 28px; margin: 16px 0 12px;">Verify your email</h1>
      <p style="font-family: -apple-system, sans-serif; font-size: 14px; line-height: 1.6; color: #4e4740;">
        Hello ${safeName},<br/>
        Please confirm your email address to activate full account security and trusted Google sign-in linking. This link expires in 24 hours.
      </p>
      <p style="margin: 24px 0;">
        <a href="${params.verificationUrl}" style="display:inline-block;padding:12px 22px;background:#141210;color:#f7f4ee;text-decoration:none;font-family:-apple-system,sans-serif;font-size:12px;letter-spacing:0.16em;text-transform:uppercase;">
          Verify Email
        </a>
      </p>
      <p style="font-family: -apple-system, sans-serif; font-size: 12px; color: #766d63;">
        If you did not create an OFFHOUR account, you can safely ignore this email.
      </p>
    </div>
  `;

  const res = await sendTransactionalEmail({
    to: params.to,
    subject: 'Verify your OFFHOUR email address',
    html,
    purpose: 'verification',
  });
  return { sent: res.sent, provider: res.provider };
}
