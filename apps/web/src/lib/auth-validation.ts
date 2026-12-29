export interface LoginFields {
  email: string;
  password: string;
}

export interface RegisterFields {
  name: string;
  email: string;
  password: string;
}

export type FieldErrors<T extends object> = Partial<Record<keyof T, string>>;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const AUTH_ROUTES = new Set(['/login', '/register']);

/**
 * Prevents open redirects by allowing only relative same-origin paths
 * starting with a single forward slash and excluding auth loop targets.
 */
function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

export function sanitizeRedirectPath(
  raw: string | null | undefined,
  fallback = '/'
): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//')) return fallback;
  if (trimmed.includes('\\')) return fallback;
  if (hasControlChar(trimmed)) return fallback;

  try {
    const parsed = new URL(trimmed, 'http://offhour.local');
    if (parsed.origin !== 'http://offhour.local') return fallback;
    if (AUTH_ROUTES.has(parsed.pathname)) return fallback;
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return fallback;
  }
}

export function validateLoginForm(fields: LoginFields): FieldErrors<LoginFields> | null {
  const errors: FieldErrors<LoginFields> = {};
  const email = fields.email.trim();

  if (!email) {
    errors.email = 'Enter your email address.';
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = 'Enter a valid email address.';
  }

  if (!fields.password) {
    errors.password = 'Enter your password.';
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

export function validateRegisterForm(
  fields: RegisterFields
): FieldErrors<RegisterFields> | null {
  const errors: FieldErrors<RegisterFields> = {};
  const name = fields.name.trim();
  const email = fields.email.trim();

  if (!name) {
    errors.name = 'Enter your full name.';
  } else if (name.length > 120) {
    errors.name = 'Name must be 120 characters or fewer.';
  }

  if (!email) {
    errors.email = 'Enter your email address.';
  } else if (!EMAIL_PATTERN.test(email)) {
    errors.email = 'Enter a valid email address.';
  }

  if (!fields.password) {
    errors.password = 'Create a password.';
  } else if (fields.password.length < 8) {
    errors.password = 'Password must be at least 8 characters.';
  } else if (fields.password.length > 128) {
    errors.password = 'Password must be 128 characters or fewer.';
  }

  return Object.keys(errors).length > 0 ? errors : null;
}

export function isGoogleAuthAvailable(
  status: { googleEnabled?: unknown } | null | undefined
): boolean {
  return status?.googleEnabled === true;
}
