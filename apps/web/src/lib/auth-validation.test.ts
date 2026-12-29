import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  isGoogleAuthAvailable,
  sanitizeRedirectPath,
  validateLoginForm,
  validateRegisterForm,
} from './auth-validation';

describe('auth validation & safe redirect helpers', () => {
  it('allows safe relative same-origin redirect paths', () => {
    assert.equal(sanitizeRedirectPath('/collection'), '/collection');
    assert.equal(
      sanitizeRedirectPath('/collection?category=mens&sort=price'),
      '/collection?category=mens&sort=price'
    );
    assert.equal(
      sanitizeRedirectPath('/products/classic-white-oxford-shirt'),
      '/products/classic-white-oxford-shirt'
    );
  });

  it('blocks external URLs, protocol-relative URLs, backslashes, and auth loop targets', () => {
    assert.equal(sanitizeRedirectPath('https://evil.example/phish'), '/');
    assert.equal(sanitizeRedirectPath('http://evil.example'), '/');
    assert.equal(sanitizeRedirectPath('//evil.example/phish'), '/');
    assert.equal(sanitizeRedirectPath('/\\evil.example'), '/');
    assert.equal(sanitizeRedirectPath('javascript:alert(1)'), '/');
    assert.equal(sanitizeRedirectPath('/login'), '/');
    assert.equal(sanitizeRedirectPath('/register'), '/');
    assert.equal(sanitizeRedirectPath(''), '/');
    assert.equal(sanitizeRedirectPath(null), '/');
    assert.equal(sanitizeRedirectPath('https://evil.example', '/collection'), '/collection');
  });

  it('validates login form inputs accurately', () => {
    assert.deepEqual(validateLoginForm({ email: '', password: '' }), {
      email: 'Enter your email address.',
      password: 'Enter your password.',
    });
    assert.equal(
      validateLoginForm({ email: 'bad-email', password: 'secret' })?.email,
      'Enter a valid email address.'
    );
    assert.equal(
      validateLoginForm({ email: 'aria@offhour.test', password: 'Password123!' }),
      null
    );
  });

  it('validates registration form matching Better Auth password bounds (8–128)', () => {
    const short = validateRegisterForm({
      name: '',
      email: 'invalid',
      password: 'short',
    });
    assert.ok(short?.name);
    assert.ok(short?.email);
    assert.equal(short?.password, 'Password must be at least 8 characters.');

    assert.equal(
      validateRegisterForm({
        name: 'Aria Mehta',
        email: 'aria@offhour.test',
        password: 'StrongPassword!123',
      }),
      null
    );
  });

  it('never uses localStorage or sessionStorage or client-supplied role in auth UI', () => {
    const files = [
      path.join(__dirname, '../components/AuthProvider/AuthProvider.tsx'),
      path.join(__dirname, '../components/AuthForm/LoginForm.tsx'),
      path.join(__dirname, '../components/AuthForm/RegisterForm.tsx'),
    ];
    for (const file of files) {
      const src = fs.readFileSync(file, 'utf8');
      assert.equal(src.includes('localStorage'), false, `${file} must not touch localStorage`);
      assert.equal(src.includes('sessionStorage'), false, `${file} must not touch sessionStorage`);
      assert.equal(src.includes("role: 'ADMIN'"), false, `${file} must not send ADMIN role`);
    }
  });

  it('enables Google auth UI strictly when googleEnabled === true', () => {
    assert.equal(isGoogleAuthAvailable({ googleEnabled: true }), true);
    assert.equal(isGoogleAuthAvailable({ googleEnabled: false }), false);
    assert.equal(isGoogleAuthAvailable({ googleEnabled: 'true' }), false);
    assert.equal(isGoogleAuthAvailable({}), false);
    assert.equal(isGoogleAuthAvailable(null), false);
    assert.equal(isGoogleAuthAvailable(undefined), false);
  });

  it('gates GoogleAuthButton and divider on googleEnabled in LoginForm and RegisterForm', () => {
    const loginSrc = fs.readFileSync(
      path.join(__dirname, '../components/AuthForm/LoginForm.tsx'),
      'utf8'
    );
    const registerSrc = fs.readFileSync(
      path.join(__dirname, '../components/AuthForm/RegisterForm.tsx'),
      'utf8'
    );
    assert.ok(loginSrc.includes('useGoogleAuthEnabled()'));
    assert.ok(loginSrc.includes('{googleEnabled && ('));
    assert.ok(registerSrc.includes('useGoogleAuthEnabled()'));
    assert.ok(registerSrc.includes('{!successEmail && googleEnabled && ('));
  });
});
