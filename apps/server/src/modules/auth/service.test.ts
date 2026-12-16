import { describe, expect, it } from 'vitest';
import { createInMemoryDatabase } from '../persistence/db.js';
import { MemoryEmailSender } from '../infra/email.js';
import { loadConfig } from '../infra/config.js';
import type { Clock } from '../infra/clock.js';
import { AuthService } from './service.js';

function createFixture() {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  let current = Date.parse('2026-12-16T08:00:00.000Z');
  const clock: Clock = { now: () => new Date(current).toISOString() };
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'https://branch-chat.test',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    SESSION_TTL_DAYS: '30'
  });
  const auth = new AuthService(db, config, emailSender, clock);
  return {
    db,
    emailSender,
    auth,
    advance(ms: number) {
      current += ms;
    }
  };
}

describe('AuthService', () => {
  it('registers a user, stores only token hashes, and verifies email once', async () => {
    const { db, auth, emailSender } = createFixture();
    const result = await auth.register({ email: 'User@Example.com', password: 'password-12345' });

    expect(result.created).toBe(true);
    expect(result.user?.email).toBe('user@example.com');
    expect(result.user?.emailVerified).toBe(false);
    expect(result.verificationToken).toBeTruthy();
    expect(result.devVerificationUrl).toContain('https://branch-chat.test/verify-email?token=');
    expect(emailSender.messages).toHaveLength(1);

    const stored = db.prepare('SELECT token_hash FROM email_tokens').get() as { token_hash: string };
    expect(stored.token_hash).not.toBe(result.verificationToken);
    expect(stored.token_hash).toHaveLength(64);

    const user = await auth.verifyEmail(result.verificationToken!);
    expect(user.emailVerified).toBe(true);
    await expect(auth.verifyEmail(result.verificationToken!)).rejects.toMatchObject({ code: 'INVALID_VERIFICATION_TOKEN' });
  });

  it('does not create a duplicate account or reveal existence on repeated registration', async () => {
    const { auth, db } = createFixture();
    await auth.register({ email: 'user@example.com', password: 'password-12345' });
    const duplicate = await auth.register({ email: 'user@example.com', password: 'password-12345' });
    expect(duplicate.created).toBe(false);
    expect(duplicate.user).toBeNull();
    const count = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    expect(count.count).toBe(1);
  });

  it('logs in, stores session token hashes, and invalidates on logout', async () => {
    const { auth, db } = createFixture();
    const registration = await auth.register({ email: 'user@example.com', password: 'password-12345' });
    await auth.verifyEmail(registration.verificationToken!);

    const login = await auth.login({ email: 'user@example.com', password: 'password-12345' });
    expect(login.user.emailVerified).toBe(true);
    expect(login.token).toHaveLength(43);
    expect(login.session.csrfToken).toHaveLength(32);

    const sessionRow = db.prepare('SELECT token_hash FROM sessions').get() as { token_hash: string };
    expect(sessionRow.token_hash).not.toBe(login.token);

    expect(auth.getSession(login.token)?.user.id).toBe(login.user.id);
    auth.logout(login.token);
    expect(auth.getSession(login.token)).toBeNull();
  });

  it('rejects wrong passwords without revealing whether an account exists', async () => {
    const { auth } = createFixture();
    await auth.register({ email: 'user@example.com', password: 'password-12345' });
    await expect(auth.login({ email: 'user@example.com', password: 'wrong-password' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: '邮箱或密码不正确。'
    });
    await expect(auth.login({ email: 'missing@example.com', password: 'wrong-password' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS',
      message: '邮箱或密码不正确。'
    });
  });

  it('resets password once and invalidates existing sessions', async () => {
    const { auth } = createFixture();
    const registration = await auth.register({ email: 'user@example.com', password: 'password-12345' });
    await auth.verifyEmail(registration.verificationToken!);
    const login = await auth.login({ email: 'user@example.com', password: 'password-12345' });

    const reset = await auth.forgotPassword('user@example.com');
    expect(reset.devResetUrl).toContain('/reset-password?token=');
    const token = new URL(reset.devResetUrl!).searchParams.get('token')!;

    await auth.resetPassword(token, 'new-password-67890');
    expect(auth.getSession(login.token)).toBeNull();
    await expect(auth.login({ email: 'user@example.com', password: 'password-12345' })).rejects.toMatchObject({
      code: 'INVALID_CREDENTIALS'
    });
    const nextLogin = await auth.login({ email: 'user@example.com', password: 'new-password-67890' });
    expect(nextLogin.user.email).toBe('user@example.com');
    await expect(auth.resetPassword(token, 'another-password-1')).rejects.toMatchObject({ code: 'INVALID_RESET_TOKEN' });
  });

  it('does not reveal whether forgot-password email exists', async () => {
    const { auth, emailSender } = createFixture();
    const result = await auth.forgotPassword('missing@example.com');
    expect(result.devResetUrl).toBeNull();
    expect(emailSender.messages).toHaveLength(0);
  });

  it('changes password with current-password verification and keeps only the active session', async () => {
    const { auth } = createFixture();
    const registration = await auth.register({ email: 'user@example.com', password: 'password-12345' });
    await auth.verifyEmail(registration.verificationToken!);
    const first = await auth.login({ email: 'user@example.com', password: 'password-12345' });
    const second = await auth.login({ email: 'user@example.com', password: 'password-12345' });

    await expect(auth.changePassword(first.user.id, 'wrong-password', 'new-password-67890')).rejects.toMatchObject({
      code: 'REAUTH_FAILED'
    });
    await auth.changePassword(first.user.id, 'password-12345', 'new-password-67890', first.session.id);
    expect(auth.getSession(first.token)).not.toBeNull();
    expect(auth.getSession(second.token)).toBeNull();
  });

  it('bootstraps an administrator idempotently', async () => {
    const { auth } = createFixture();
    const first = await auth.bootstrapAdmin('Admin@Example.com', 'admin-password-123');
    expect(first.role).toBe('admin');
    expect(first.emailVerified).toBe(true);
    const second = await auth.bootstrapAdmin('admin@example.com', 'admin-password-456');
    expect(second.id).toBe(first.id);
    expect(second.role).toBe('admin');
  });

  it('expires verification and session tokens', async () => {
    const { auth, advance } = createFixture();
    const registration = await auth.register({ email: 'user@example.com', password: 'password-12345' });
    advance(25 * 60 * 60 * 1000);
    await expect(auth.verifyEmail(registration.verificationToken!)).rejects.toMatchObject({
      code: 'INVALID_VERIFICATION_TOKEN'
    });

    const second = await auth.register({ email: 'second@example.com', password: 'password-12345' });
    await auth.verifyEmail(second.verificationToken!);
    const login = await auth.login({ email: 'second@example.com', password: 'password-12345' });
    advance(31 * 24 * 60 * 60 * 1000);
    expect(auth.getSession(login.token)).toBeNull();
  });
});
