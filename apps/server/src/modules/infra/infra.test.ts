import { describe, expect, it, vi } from 'vitest';
import {
  ConsoleEmailSender,
  MemoryEmailSender,
  RateLimiter,
  decryptSecret,
  encryptSecret,
  hashPassword,
  hashToken,
  isPrivateAddress,
  loadConfig,
  maskSecret,
  safeEqual,
  validateModelBaseUrl,
  verifyPassword
} from './index.js';

describe('infra config', () => {
  it('requires an encryption key in production', () => {
    expect(() => loadConfig({ NODE_ENV: 'production', EMAIL_DELIVERY_MODE: 'smtp', SMTP_HOST: 'smtp.example.com' })).toThrow(
      'APP_ENCRYPTION_KEY'
    );
  });

  it('accepts a 32-byte base64 key and rejects malformed keys', () => {
    const key = Buffer.alloc(32, 7).toString('base64');
    const config = loadConfig({ NODE_ENV: 'test', APP_ENCRYPTION_KEY: key });
    expect(config.encryptionKey.length).toBe(32);
    expect(() => loadConfig({ NODE_ENV: 'test', APP_ENCRYPTION_KEY: 'short' })).toThrow('32-byte');
  });

  it('does not enable dev preview in production', () => {
    const key = Buffer.alloc(32, 1).toString('base64');
    const config = loadConfig({
      NODE_ENV: 'production',
      APP_ENCRYPTION_KEY: key,
      EMAIL_DELIVERY_MODE: 'smtp',
      SMTP_HOST: 'smtp.example.com',
      ALLOW_DEV_EMAIL_PREVIEW: 'true',
      ALLOW_PRIVATE_MODEL_URLS: 'true'
    });
    expect(config.allowDevEmailPreview).toBe(false);
    expect(config.allowPrivateModelUrls).toBe(false);
  });
});

describe('crypto helpers', () => {
  it('hashes and verifies passwords with scrypt', async () => {
    const hash = await hashPassword('correct horse battery staple');
    expect(hash).toMatch(/^scrypt\$/);
    expect(await verifyPassword('correct horse battery staple', hash)).toBe(true);
    expect(await verifyPassword('wrong password', hash)).toBe(false);
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
  });

  it('encrypts and decrypts model secrets with authenticated encryption', () => {
    const key = Buffer.alloc(32, 9);
    const encrypted = encryptSecret('sk-test-secret-value', key);
    expect(encrypted.ciphertext).not.toContain('sk-test');
    expect(decryptSecret(encrypted, key)).toBe('sk-test-secret-value');
    expect(() => decryptSecret({ ...encrypted, tag: Buffer.alloc(16).toString('base64') }, key)).toThrow();
  });

  it('masks secrets and compares tokens safely', () => {
    expect(maskSecret('sk-1234567890')).toBe('****7890');
    expect(maskSecret('abc')).toBe('****');
    expect(safeEqual(hashToken('token'), hashToken('token'))).toBe(true);
    expect(safeEqual(hashToken('token'), hashToken('other'))).toBe(false);
  });
});

describe('model URL security', () => {
  it('blocks non-http, credentials, private addresses, and metadata endpoints by default', async () => {
    await expect(validateModelBaseUrl('file:///etc/passwd', { allowPrivate: false })).rejects.toThrow('HTTP');
    await expect(validateModelBaseUrl('https://user:pass@example.com/v1', { allowPrivate: false })).rejects.toThrow(
      '用户名'
    );
    await expect(validateModelBaseUrl('http://127.0.0.1:11434/v1', { allowPrivate: false })).rejects.toThrow('私有');
    await expect(validateModelBaseUrl('http://169.254.169.254/latest', { allowPrivate: false })).rejects.toThrow('私有');
    await expect(validateModelBaseUrl('http://localhost:11434/v1', { allowPrivate: false })).rejects.toThrow('本地');
  });

  it('allows private addresses only when explicitly enabled for development', async () => {
    const url = await validateModelBaseUrl('http://127.0.0.1:11434/v1', { allowPrivate: true });
    expect(url.port).toBe('11434');
    expect(isPrivateAddress('10.0.0.5')).toBe(true);
    expect(isPrivateAddress('8.8.8.8')).toBe(false);
    expect(isPrivateAddress('::1')).toBe(true);
  });
});

describe('email and rate limiting', () => {
  it('keeps email bodies out of console logs', async () => {
    const log = vi.fn();
    const sender = new ConsoleEmailSender(log);
    await sender.send({ to: 'user@example.com', subject: 'Verify', text: 'secret-token-link' });
    expect(log).toHaveBeenCalledWith('[email:console] to=user@example.com subject="Verify"');
    expect(log.mock.calls[0]?.[0]).not.toContain('secret-token-link');
    expect(sender.messages).toHaveLength(1);
  });

  it('captures messages in memory for tests', async () => {
    const sender = new MemoryEmailSender();
    await sender.send({ to: 'user@example.com', subject: 'Reset', text: 'link' });
    expect(sender.messages).toEqual([{ to: 'user@example.com', subject: 'Reset', text: 'link' }]);
  });

  it('limits requests inside a time window', () => {
    let now = 1000;
    const limiter = new RateLimiter(() => now);
    expect(limiter.check('login:ip', 2, 1000).allowed).toBe(true);
    expect(limiter.check('login:ip', 2, 1000).allowed).toBe(true);
    const blocked = limiter.check('login:ip', 2, 1000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(1);
    now = 2000;
    expect(limiter.check('login:ip', 2, 1000).allowed).toBe(true);
  });
});
