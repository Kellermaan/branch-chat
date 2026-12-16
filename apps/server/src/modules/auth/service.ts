import type { AppDatabase } from '../persistence/db.js';
import type { AppConfig } from '../infra/config.js';
import type { EmailSender } from '../infra/email.js';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { AppError } from '../infra/errors.js';
import { generateToken, hashPassword, hashToken, newId, verifyPassword } from '../infra/crypto.js';
import type { UserRole, UserSummary } from '@branch-chat/shared';

const DUMMY_PASSWORD_HASH =
  'scrypt$16384$8$1$2rkUwHryRiiL+ihUGvtHZg==$JH/Th1H7FQrVmQ0z57rkO5e0jMWKMSbnht3uBobkAwsFXqAitKQTWEEYIyH7q8eVfmph1YTCoG5iy2J1M26cng==';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  email_verified_at: string | null;
  created_at: string;
  updated_at: string;
  version: number;
}

interface SessionRow {
  id: string;
  user_id: string;
  token_hash: string;
  csrf_token: string;
  expires_at: string;
  created_at: string;
  last_seen_at: string;
}

export interface AuthSession {
  id: string;
  userId: string;
  csrfToken: string;
  expiresAt: string;
  createdAt: string;
}

export interface AuthenticatedSession {
  user: UserSummary;
  session: AuthSession;
}

export interface LoginResult extends AuthenticatedSession {
  token: string;
}

export interface RegisterResult {
  created: boolean;
  user: UserSummary | null;
  devVerificationUrl: string | null;
  verificationToken: string | null;
}

export class AuthService {
  constructor(
    private readonly db: AppDatabase,
    private readonly config: AppConfig,
    private readonly emailSender: EmailSender,
    private readonly clock: Clock = systemClock
  ) {}

  async register(input: { email: string; password: string }): Promise<RegisterResult> {
    const email = input.email.trim().toLowerCase();
    const existing = this.findUserByEmail(email);

    if (existing) {
      if (!existing.email_verified_at) {
        const token = await this.issueEmailToken(existing.id, 'verify_email', 24 * 60 * 60 * 1000);
        await this.sendVerificationEmail(existing.email, token);
        return {
          created: false,
          user: null,
          devVerificationUrl: this.config.allowDevEmailPreview ? this.verificationUrl(token) : null,
          verificationToken: this.config.allowDevEmailPreview ? token : null
        };
      }
      return { created: false, user: null, devVerificationUrl: null, verificationToken: null };
    }

    const passwordHash = await hashPassword(input.password);
    const userId = newId();
    const now = this.clock.now();
    const token = generateToken(32);
    const tokenHash = hashToken(token);

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (id, email, password_hash, role, email_verified_at, created_at, updated_at)
           VALUES (?, ?, ?, 'user', NULL, ?, ?)`
        )
        .run(userId, email, passwordHash, now, now);
      this.db
        .prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)')
        .run(userId, now);
      this.db
        .prepare(
          `INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at, used_at, created_at)
           VALUES (?, ?, 'verify_email', ?, ?, NULL, ?)`
        )
        .run(newId(), userId, tokenHash, this.expiresAt(24 * 60 * 60 * 1000), now);
    })();

    await this.sendVerificationEmail(email, token);
    const user = this.findUserById(userId);
    return {
      created: true,
      user: user ? this.toUserSummary(user) : null,
      devVerificationUrl: this.config.allowDevEmailPreview ? this.verificationUrl(token) : null,
      verificationToken: this.config.allowDevEmailPreview ? token : null
    };
  }

  async verifyEmail(token: string): Promise<UserSummary> {
    const tokenHash = hashToken(token);
    const now = this.clock.now();
    const row = this.db
      .prepare(
        `SELECT id, user_id, expires_at, used_at
         FROM email_tokens
         WHERE token_hash = ? AND kind = 'verify_email'`
      )
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: string; used_at: string | null }
      | undefined;

    if (!row || row.used_at || row.expires_at <= now) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', '验证链接无效或已过期。');
    }

    this.db.transaction(() => {
      this.db.prepare('UPDATE email_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
      this.db
        .prepare(
          'UPDATE users SET email_verified_at = COALESCE(email_verified_at, ?), updated_at = ?, version = version + 1 WHERE id = ?'
        )
        .run(now, now, row.user_id);
    })();

    const user = this.findUserById(row.user_id);
    if (!user) {
      throw new AppError(400, 'INVALID_VERIFICATION_TOKEN', '验证链接无效或已过期。');
    }
    return this.toUserSummary(user);
  }

  async resendVerification(emailInput: string): Promise<{ devVerificationUrl: string | null }> {
    const email = emailInput.trim().toLowerCase();
    const user = this.findUserByEmail(email);
    if (!user || user.email_verified_at) {
      return { devVerificationUrl: null };
    }

    const token = await this.issueEmailToken(user.id, 'verify_email', 24 * 60 * 60 * 1000);
    await this.sendVerificationEmail(user.email, token);
    return { devVerificationUrl: this.config.allowDevEmailPreview ? this.verificationUrl(token) : null };
  }

  async login(input: { email: string; password: string }): Promise<LoginResult> {
    const email = input.email.trim().toLowerCase();
    const user = this.findUserByEmail(email);
    const passwordMatches = await verifyPassword(input.password, user?.password_hash ?? DUMMY_PASSWORD_HASH);

    if (!user || !passwordMatches) {
      throw new AppError(401, 'INVALID_CREDENTIALS', '邮箱或密码不正确。');
    }

    const now = this.clock.now();
    const token = generateToken(32);
    const csrfToken = generateToken(24);
    const sessionId = newId();
    const expiresAt = this.expiresAt(this.config.sessionTtlDays * 24 * 60 * 60 * 1000);

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').run(user.id, now);
      this.db
        .prepare(
          `INSERT INTO sessions (id, user_id, token_hash, csrf_token, expires_at, created_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(sessionId, user.id, hashToken(token), csrfToken, expiresAt, now, now);
    })();

    return {
      user: this.toUserSummary(user),
      session: {
        id: sessionId,
        userId: user.id,
        csrfToken,
        expiresAt,
        createdAt: now
      },
      token
    };
  }

  getSession(token: string): AuthenticatedSession | null {
    if (!token) {
      return null;
    }
    const tokenHash = hashToken(token);
    const session = this.db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash) as
      | SessionRow
      | undefined;
    if (!session) {
      return null;
    }

    const now = this.clock.now();
    if (session.expires_at <= now) {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
      return null;
    }

    const user = this.findUserById(session.user_id);
    if (!user) {
      this.db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
      return null;
    }

    this.db.prepare('UPDATE sessions SET last_seen_at = ? WHERE id = ?').run(now, session.id);
    return {
      user: this.toUserSummary(user),
      session: this.toAuthSession(session)
    };
  }

  logout(token: string): void {
    if (!token) {
      return;
    }
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
  }

  async forgotPassword(emailInput: string): Promise<{ devResetUrl: string | null }> {
    const email = emailInput.trim().toLowerCase();
    const user = this.findUserByEmail(email);
    if (!user) {
      return { devResetUrl: null };
    }

    const token = await this.issueEmailToken(user.id, 'reset_password', 60 * 60 * 1000);
    const resetUrl = this.resetUrl(token);
    await this.emailSender.send({
      to: user.email,
      subject: 'Branch Chat 重置密码',
      text: `请在 1 小时内打开以下链接重置密码：\n${resetUrl}\n\n如果这不是你的操作，请忽略此邮件。`
    });
    return { devResetUrl: this.config.allowDevEmailPreview ? resetUrl : null };
  }

  async resetPassword(token: string, newPassword: string): Promise<UserSummary> {
    const tokenHash = hashToken(token);
    const now = this.clock.now();
    const row = this.db
      .prepare(
        `SELECT id, user_id, expires_at, used_at
         FROM email_tokens
         WHERE token_hash = ? AND kind = 'reset_password'`
      )
      .get(tokenHash) as
      | { id: string; user_id: string; expires_at: string; used_at: string | null }
      | undefined;

    if (!row || row.used_at || row.expires_at <= now) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', '重置链接无效或已过期。');
    }

    const passwordHash = await hashPassword(newPassword);
    this.db.transaction(() => {
      this.db
        .prepare('UPDATE users SET password_hash = ?, updated_at = ?, version = version + 1 WHERE id = ?')
        .run(passwordHash, now, row.user_id);
      this.db.prepare('UPDATE email_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
      this.db
        .prepare(
          "UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND kind = 'reset_password' AND used_at IS NULL"
        )
        .run(now, row.user_id);
      this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.user_id);
    })();

    const user = this.findUserById(row.user_id);
    if (!user) {
      throw new AppError(400, 'INVALID_RESET_TOKEN', '重置链接无效或已过期。');
    }
    return this.toUserSummary(user);
  }

  async changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    keepSessionId?: string
  ): Promise<void> {
    const user = await this.verifyCurrentPassword(userId, currentPassword);
    const passwordHash = await hashPassword(newPassword);
    const now = this.clock.now();

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE users SET password_hash = ?, updated_at = ?, version = version + 1 WHERE id = ?')
        .run(passwordHash, now, userId);
      if (keepSessionId) {
        this.db.prepare('DELETE FROM sessions WHERE user_id = ? AND id <> ?').run(userId, keepSessionId);
      } else {
        this.db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
      }
    })();
    void user;
  }

  async verifyCurrentPassword(userId: string, password: string): Promise<UserSummary> {
    const user = this.findUserById(userId);
    const matches = await verifyPassword(password, user?.password_hash ?? DUMMY_PASSWORD_HASH);
    if (!user || !matches) {
      throw new AppError(401, 'REAUTH_FAILED', '身份验证失败，请重新输入当前密码。');
    }
    return this.toUserSummary(user);
  }

  async bootstrapAdmin(emailInput: string, password: string): Promise<UserSummary> {
    const email = emailInput.trim().toLowerCase();
    const existing = this.findUserByEmail(email);
    const passwordHash = await hashPassword(password);
    const now = this.clock.now();

    if (existing) {
      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE users
             SET role = 'admin', email_verified_at = COALESCE(email_verified_at, ?), password_hash = ?, updated_at = ?, version = version + 1
             WHERE id = ?`
          )
          .run(now, passwordHash, now, existing.id);
        this.db
          .prepare('INSERT OR IGNORE INTO user_settings (user_id, updated_at) VALUES (?, ?)')
          .run(existing.id, now);
      })();
      const user = this.findUserById(existing.id);
      if (!user) {
        throw new Error('Failed to bootstrap administrator.');
      }
      return this.toUserSummary(user);
    }

    const userId = newId();
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (id, email, password_hash, role, email_verified_at, created_at, updated_at)
           VALUES (?, ?, ?, 'admin', ?, ?, ?)`
        )
        .run(userId, email, passwordHash, now, now, now);
      this.db.prepare('INSERT INTO user_settings (user_id, updated_at) VALUES (?, ?)').run(userId, now);
    })();

    const user = this.findUserById(userId);
    if (!user) {
      throw new Error('Failed to bootstrap administrator.');
    }
    return this.toUserSummary(user);
  }

  findUserById(userId: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as UserRow | undefined;
  }

  findUserByEmail(email: string): UserRow | undefined {
    return this.db.prepare('SELECT * FROM users WHERE email = ?').get(email) as UserRow | undefined;
  }

  toUserSummary(user: UserRow): UserSummary {
    return {
      id: user.id,
      email: user.email,
      role: user.role,
      emailVerified: user.email_verified_at !== null,
      createdAt: user.created_at,
      version: user.version
    };
  }

  private async issueEmailToken(userId: string, kind: 'verify_email' | 'reset_password', ttlMs: number): Promise<string> {
    const token = generateToken(32);
    const now = this.clock.now();
    this.db.transaction(() => {
      this.db
        .prepare('UPDATE email_tokens SET used_at = ? WHERE user_id = ? AND kind = ? AND used_at IS NULL')
        .run(now, userId, kind);
      this.db
        .prepare(
          `INSERT INTO email_tokens (id, user_id, kind, token_hash, expires_at, used_at, created_at)
           VALUES (?, ?, ?, ?, ?, NULL, ?)`
        )
        .run(newId(), userId, kind, hashToken(token), this.expiresAt(ttlMs), now);
    })();
    return token;
  }

  private async sendVerificationEmail(email: string, token: string): Promise<void> {
    const verifyUrl = this.verificationUrl(token);
    await this.emailSender.send({
      to: email,
      subject: 'Branch Chat 验证邮箱',
      text: `请在 24 小时内打开以下链接完成邮箱验证：\n${verifyUrl}\n\n如果这不是你的操作，请忽略此邮件。`
    });
  }

  private verificationUrl(token: string): string {
    return `${this.config.appOrigin}/verify-email?token=${encodeURIComponent(token)}`;
  }

  private resetUrl(token: string): string {
    return `${this.config.appOrigin}/reset-password?token=${encodeURIComponent(token)}`;
  }

  private expiresAt(ttlMs: number): string {
    return new Date(Date.parse(this.clock.now()) + ttlMs).toISOString();
  }

  private toAuthSession(session: SessionRow): AuthSession {
    return {
      id: session.id,
      userId: session.user_id,
      csrfToken: session.csrf_token,
      expiresAt: session.expires_at,
      createdAt: session.created_at
    };
  }
}
