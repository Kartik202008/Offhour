import { getEnv } from './env.js';

export interface SendResetPasswordEmailParams {
  to: string;
  name?: string | null;
  resetUrl: string;
}

type ResetEmailHook = (params: SendResetPasswordEmailParams) => Promise<void>;

let testHook: ResetEmailHook | null = null;

/**
 * Allows integration tests to capture password-reset emails deterministically
 * without logging tokens or requiring live SMTP/Resend credentials.
 */
export function setResetPasswordEmailHook(hook: ResetEmailHook | null): void {
  testHook = hook;
}

export async function sendPasswordResetEmail(
  params: SendResetPasswordEmailParams
): Promise<{ sent: boolean; provider: 'resend' | 'hook' | 'unconfigured' }> {
  if (testHook) {
    await testHook(params);
    return { sent: true, provider: 'hook' };
  }

  const env = getEnv();
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    // Never log resetUrl or token!
    console.warn(
      JSON.stringify({
        level: 'warn',
        msg: 'password reset email skipped: RESEND_API_KEY or EMAIL_FROM not configured',
      })
    );
    return { sent: false, provider: 'unconfigured' };
  }

  const safeName = params.name?.trim() || 'there';
  const html = `
    <div style="font-family: Georgia, serif; color: #141210; max-width: 520px; margin: 0 auto; padding: 24px;">
      <p style="letter-spacing: 0.28em; font-size: 13px; text-transform: uppercase;">OFFHOUR</p>
      <h1 style="font-weight: 300; font-size: 28px; margin: 16px 0 12px;">Reset your password</h1>
      <p style="font-family: -apple-system, sans-serif; font-size: 14px; line-height: 1.6; color: #4e4740;">
        Hello ${safeName.replace(/[<>&"']/g, '')},<br/>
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

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [params.to],
      subject: 'Reset your OFFHOUR password',
      html,
    }),
  });

  if (!res.ok) {
    throw new Error(`Email provider rejected password reset request (${res.status})`);
  }

  return { sent: true, provider: 'resend' };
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
 * without logging tokens or requiring live SMTP/Resend credentials.
 */
export function setVerificationEmailHook(hook: VerificationEmailHook | null): void {
  verificationTestHook = hook;
}

export async function sendVerificationEmail(
  params: SendVerificationEmailParams
): Promise<{ sent: boolean; provider: 'resend' | 'hook' | 'unconfigured' }> {
  if (verificationTestHook) {
    await verificationTestHook(params);
    return { sent: true, provider: 'hook' };
  }

  const env = getEnv();
  if (!env.RESEND_API_KEY || !env.EMAIL_FROM) {
    // Never log verificationUrl or token!
    console.warn(
      JSON.stringify({
        level: 'warn',
        msg: 'verification email skipped: RESEND_API_KEY or EMAIL_FROM not configured',
      })
    );
    return { sent: false, provider: 'unconfigured' };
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

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [params.to],
      subject: 'Verify your OFFHOUR email address',
      html,
    }),
  });

  if (!res.ok) {
    throw new Error(`Email provider rejected verification request (${res.status})`);
  }

  return { sent: true, provider: 'resend' };
}
