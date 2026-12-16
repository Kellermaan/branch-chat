import { createHash } from 'node:crypto';

export type EmailDeliveryMode = 'console' | 'smtp';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  databasePath: string;
  appOrigin: string;
  sessionCookieSecure: boolean;
  sessionTtlDays: number;
  encryptionKey: Buffer;
  adminEmail: string | null;
  adminPassword: string | null;
  emailDeliveryMode: EmailDeliveryMode;
  emailFrom: string;
  smtp: {
    host: string;
    port: number;
    user: string;
    password: string;
    secure: boolean;
  };
  allowDevEmailPreview: boolean;
  allowPrivateModelUrls: boolean;
  isProduction: boolean;
}

function parseEncryptionKey(raw: string | undefined, nodeEnv: string): Buffer {
  if (!raw) {
    if (nodeEnv === 'production') {
      throw new Error('APP_ENCRYPTION_KEY is required in production.');
    }
    return createHash('sha256').update('branch-chat-development-only-key').digest();
  }

  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    return Buffer.from(raw, 'hex');
  }

  const decoded = Buffer.from(raw, 'base64');
  if (decoded.length !== 32) {
    throw new Error('APP_ENCRYPTION_KEY must be a 32-byte base64 value or a 64-character hex value.');
  }
  return decoded;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const isProduction = nodeEnv === 'production';
  const emailDeliveryMode: EmailDeliveryMode = env.EMAIL_DELIVERY_MODE === 'smtp' ? 'smtp' : 'console';

  if (isProduction && emailDeliveryMode !== 'smtp') {
    throw new Error('EMAIL_DELIVERY_MODE=smtp is required in production.');
  }

  const smtpHost = env.SMTP_HOST ?? '';
  if (emailDeliveryMode === 'smtp' && !smtpHost) {
    throw new Error('SMTP_HOST is required when EMAIL_DELIVERY_MODE=smtp.');
  }

  return {
    nodeEnv,
    port: Number.parseInt(env.PORT ?? '3001', 10),
    databasePath: env.DATABASE_PATH ?? './data/branch-chat.sqlite',
    appOrigin: env.APP_ORIGIN ?? (isProduction ? 'http://localhost:3001' : 'http://localhost:5173'),
    sessionCookieSecure: env.SESSION_COOKIE_SECURE ? env.SESSION_COOKIE_SECURE === 'true' : isProduction,
    sessionTtlDays: Number.parseInt(env.SESSION_TTL_DAYS ?? '30', 10),
    encryptionKey: parseEncryptionKey(env.APP_ENCRYPTION_KEY, nodeEnv),
    adminEmail: env.ADMIN_EMAIL?.trim().toLowerCase() || null,
    adminPassword: env.ADMIN_PASSWORD || null,
    emailDeliveryMode,
    emailFrom: env.EMAIL_FROM ?? 'Branch Chat <no-reply@example.com>',
    smtp: {
      host: smtpHost,
      port: Number.parseInt(env.SMTP_PORT ?? '587', 10),
      user: env.SMTP_USER ?? '',
      password: env.SMTP_PASSWORD ?? '',
      secure: env.SMTP_SECURE === 'true'
    },
    allowDevEmailPreview: !isProduction && env.ALLOW_DEV_EMAIL_PREVIEW === 'true',
    allowPrivateModelUrls: !isProduction && env.ALLOW_PRIVATE_MODEL_URLS === 'true',
    isProduction
  };
}
