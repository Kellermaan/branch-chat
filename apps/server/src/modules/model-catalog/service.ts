import type { AdminModelView, AvailableModel, ModelRef, ModelSnapshot, ModelSource } from '@branch-chat/shared';
import type { AppDatabase } from '../persistence/db.js';
import type { AppConfig } from '../infra/config.js';
import type { AuthService } from '../auth/service.js';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { AppError } from '../infra/errors.js';
import { decryptSecret, encryptSecret, maskSecret, newId } from '../infra/crypto.js';
import { validateModelBaseUrl } from '../infra/url-security.js';

interface ModelConfigRow {
  id: string;
  source: ModelSource;
  owner_user_id: string | null;
  created_by: string | null;
  name: string;
  base_url: string;
  provider_model: string;
  context_window: number;
  max_output: number;
  input_price_per_1m: number | null;
  output_price_per_1m: number | null;
  encrypted_api_key: string | null;
  api_key_iv: string | null;
  api_key_tag: string | null;
  key_mask: string | null;
  has_key: number;
  enabled: number;
  version: number;
  created_at: string;
  updated_at: string;
}

interface UserSearchRow {
  id: string;
  email: string;
  role: 'user' | 'admin';
  email_verified_at: string | null;
  created_at: string;
}

export interface ResolvedModel {
  id: string;
  source: ModelSource;
  ownerUserId: string | null;
  name: string;
  baseUrl: string;
  providerModel: string;
  contextWindow: number;
  maxOutput: number;
  inputPricePer1M: number | null;
  outputPricePer1M: number | null;
  apiKey: string;
  keyMask: string | null;
  enabled: boolean;
  version: number;
}

export interface AdminModelInput {
  name: string;
  baseUrl: string;
  providerModel: string;
  contextWindow: number;
  maxOutput: number;
  inputPricePer1M?: number | null;
  outputPricePer1M?: number | null;
  apiKey: string;
  currentPassword: string;
  source: 'system' | 'admin_granted';
  enabled?: boolean;
  grantedUserIds?: string[];
}

export interface AdminModelUpdateInput {
  name?: string;
  baseUrl?: string;
  providerModel?: string;
  contextWindow?: number;
  maxOutput?: number;
  inputPricePer1M?: number | null;
  outputPricePer1M?: number | null;
  apiKey?: string;
  currentPassword?: string;
  enabled?: boolean;
  version: number;
  grantedUserIds?: string[];
}

export interface AuditLogView {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export class ModelCatalogService {
  constructor(
    private readonly db: AppDatabase,
    private readonly config: AppConfig,
    private readonly auth: AuthService,
    private readonly clock: Clock = systemClock
  ) {}

  listAvailableModels(userId: string): AvailableModel[] {
    const rows = this.db
      .prepare(
        `SELECT m.*
         FROM model_configs m
         WHERE m.enabled = 1
           AND m.has_key = 1
           AND (
             m.source = 'system'
             OR (m.source = 'admin_granted' AND EXISTS (
               SELECT 1 FROM model_grants g WHERE g.model_id = m.id AND g.user_id = ?
             ))
             OR (m.source = 'user' AND m.owner_user_id = ?)
           )
         ORDER BY
           CASE m.source WHEN 'system' THEN 0 WHEN 'admin_granted' THEN 1 ELSE 2 END,
           m.name COLLATE NOCASE`
      )
      .all(userId, userId) as ModelConfigRow[];

    return rows.map((row) => this.toAvailableModel(row));
  }

  resolveModelForUser(userId: string, ref: ModelRef): ResolvedModel {
    const row = this.db
      .prepare('SELECT * FROM model_configs WHERE id = ? AND source = ?')
      .get(ref.id, ref.source) as ModelConfigRow | undefined;

    if (!row) {
      throw new AppError(404, 'MODEL_NOT_FOUND', '所选模型不存在。');
    }

    if (!row.enabled || !row.has_key) {
      throw new AppError(400, 'MODEL_UNAVAILABLE', '所选模型当前不可用，请改选其他可用模型。');
    }

    if (row.source === 'admin_granted') {
      const grant = this.db
        .prepare('SELECT 1 AS ok FROM model_grants WHERE model_id = ? AND user_id = ?')
        .get(row.id, userId);
      if (!grant) {
        throw new AppError(400, 'MODEL_UNAVAILABLE', '所选模型当前不可用，请改选其他可用模型。');
      }
    }

    if (row.source === 'user' && row.owner_user_id !== userId) {
      throw new AppError(400, 'MODEL_UNAVAILABLE', '所选模型当前不可用，请改选其他可用模型。');
    }

    const apiKey = this.decryptRowKey(row);
    return {
      id: row.id,
      source: row.source,
      ownerUserId: row.owner_user_id,
      name: row.name,
      baseUrl: row.base_url,
      providerModel: row.provider_model,
      contextWindow: row.context_window,
      maxOutput: row.max_output,
      inputPricePer1M: row.input_price_per_1m,
      outputPricePer1M: row.output_price_per_1m,
      apiKey,
      keyMask: row.key_mask,
      enabled: row.enabled === 1,
      version: row.version
    };
  }

  toModelSnapshot(model: ResolvedModel): ModelSnapshot {
    return {
      modelId: model.id,
      source: model.source,
      name: model.name,
      providerModel: model.providerModel,
      contextWindow: model.contextWindow,
      maxOutput: model.maxOutput,
      inputPricePer1M: model.inputPricePer1M,
      outputPricePer1M: model.outputPricePer1M
    };
  }

  listAdminModels(): AdminModelView[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM model_configs
         WHERE source IN ('system', 'admin_granted')
         ORDER BY CASE source WHEN 'system' THEN 0 ELSE 1 END, name COLLATE NOCASE`
      )
      .all() as ModelConfigRow[];
    return rows.map((row) => this.toAdminModelView(row));
  }

  async createAdminModel(adminUserId: string, input: AdminModelInput): Promise<AdminModelView> {
    await this.requireAdminPassword(adminUserId, input.currentPassword);
    const baseUrl = await this.validateUrl(input.baseUrl);
    this.validateDimensions(input.contextWindow, input.maxOutput);
    const grantUserIds = input.source === 'admin_granted' ? this.validateGrantUsers(input.grantedUserIds ?? []) : [];
    const encrypted = encryptSecret(input.apiKey, this.config.encryptionKey);
    const now = this.clock.now();
    const modelId = newId();

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO model_configs
           (id, source, owner_user_id, created_by, name, base_url, provider_model, context_window, max_output,
            input_price_per_1m, output_price_per_1m, encrypted_api_key, api_key_iv, api_key_tag, key_mask, has_key,
            enabled, version, created_at, updated_at)
           VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)`
        )
        .run(
          modelId,
          input.source,
          adminUserId,
          input.name.trim(),
          baseUrl.toString().replace(/\/+$/, ''),
          input.providerModel.trim(),
          input.contextWindow,
          input.maxOutput,
          input.inputPricePer1M ?? null,
          input.outputPricePer1M ?? null,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.tag,
          maskSecret(input.apiKey),
          input.enabled === false ? 0 : 1,
          now,
          now
        );
      this.insertGrants(modelId, grantUserIds, adminUserId, now);
      this.audit(adminUserId, 'model.create', 'model', modelId, {
        source: input.source,
        name: input.name.trim(),
        enabled: input.enabled !== false,
        grantCount: grantUserIds.length
      });
    })();

    return this.getAdminModelView(modelId);
  }

  async updateAdminModel(
    adminUserId: string,
    modelId: string,
    input: AdminModelUpdateInput
  ): Promise<AdminModelView> {
    const existing = this.getAdminModelRow(modelId);
    if (!existing) {
      throw new AppError(404, 'MODEL_NOT_FOUND', '模型不存在。');
    }
    if (input.apiKey !== undefined) {
      if (!input.currentPassword) {
        throw new AppError(401, 'REAUTH_REQUIRED', '替换密钥需要重新验证当前密码。');
      }
      await this.requireAdminPassword(adminUserId, input.currentPassword);
    }

    const baseUrl = input.baseUrl !== undefined ? await this.validateUrl(input.baseUrl) : existing.base_url;
    const nextContextWindow = input.contextWindow ?? existing.context_window;
    const nextMaxOutput = input.maxOutput ?? existing.max_output;
    this.validateDimensions(nextContextWindow, nextMaxOutput);
    const grantUserIds =
      existing.source === 'admin_granted' && input.grantedUserIds !== undefined
        ? this.validateGrantUsers(input.grantedUserIds)
        : null;

    let encrypted = {
      ciphertext: existing.encrypted_api_key,
      iv: existing.api_key_iv,
      tag: existing.api_key_tag
    };
    let keyMask = existing.key_mask;
    let hasKey = existing.has_key;
    if (input.apiKey !== undefined) {
      const nextEncrypted = encryptSecret(input.apiKey, this.config.encryptionKey);
      encrypted = {
        ciphertext: nextEncrypted.ciphertext,
        iv: nextEncrypted.iv,
        tag: nextEncrypted.tag
      };
      keyMask = maskSecret(input.apiKey);
      hasKey = 1;
    }

    const now = this.clock.now();
    const nextEnabled = input.enabled === undefined ? existing.enabled : input.enabled ? 1 : 0;

    this.db.transaction(() => {
      const result = this.db
        .prepare(
          `UPDATE model_configs
           SET name = ?, base_url = ?, provider_model = ?, context_window = ?, max_output = ?,
               input_price_per_1m = ?, output_price_per_1m = ?, encrypted_api_key = ?, api_key_iv = ?,
               api_key_tag = ?, key_mask = ?, has_key = ?, enabled = ?, version = version + 1, updated_at = ?
           WHERE id = ? AND version = ?`
        )
        .run(
          input.name?.trim() ?? existing.name,
          baseUrl.toString().replace(/\/+$/, ''),
          input.providerModel?.trim() ?? existing.provider_model,
          nextContextWindow,
          nextMaxOutput,
          input.inputPricePer1M === undefined ? existing.input_price_per_1m : input.inputPricePer1M,
          input.outputPricePer1M === undefined ? existing.output_price_per_1m : input.outputPricePer1M,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.tag,
          keyMask,
          hasKey,
          nextEnabled,
          now,
          modelId,
          input.version
        );
      if (result.changes === 0) {
        throw new AppError(409, 'VERSION_CONFLICT', '模型配置已在其他位置更新，请刷新后重试。');
      }

      if (grantUserIds !== null) {
        this.db.prepare('DELETE FROM model_grants WHERE model_id = ?').run(modelId);
        this.insertGrants(modelId, grantUserIds, adminUserId, now);
        this.audit(adminUserId, 'model.grants.replace', 'model', modelId, { grantCount: grantUserIds.length });
      }
      if (input.apiKey !== undefined) {
        this.audit(adminUserId, 'model.key.replace', 'model', modelId, {});
      }
      if (input.enabled !== undefined && input.enabled !== (existing.enabled === 1)) {
        this.audit(adminUserId, input.enabled ? 'model.enable' : 'model.disable', 'model', modelId, {});
      }
      if (
        input.name !== undefined ||
        input.baseUrl !== undefined ||
        input.providerModel !== undefined ||
        input.contextWindow !== undefined ||
        input.maxOutput !== undefined ||
        input.inputPricePer1M !== undefined ||
        input.outputPricePer1M !== undefined
      ) {
        this.audit(adminUserId, 'model.update', 'model', modelId, {});
      }
    })();

    return this.getAdminModelView(modelId);
  }

  setAdminModelGrants(adminUserId: string, modelId: string, userIds: string[]): AdminModelView {
    const existing = this.getAdminModelRow(modelId);
    if (!existing) {
      throw new AppError(404, 'MODEL_NOT_FOUND', '模型不存在。');
    }
    if (existing.source !== 'admin_granted') {
      throw new AppError(400, 'MODEL_NOT_GRANTABLE', '只有管理员授权模型可以设置用户授权。');
    }
    const grantUserIds = this.validateGrantUsers(userIds);
    const now = this.clock.now();
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM model_grants WHERE model_id = ?').run(modelId);
      this.insertGrants(modelId, grantUserIds, adminUserId, now);
      this.audit(adminUserId, 'model.grants.replace', 'model', modelId, { grantCount: grantUserIds.length });
    })();
    return this.getAdminModelView(modelId);
  }

  searchUsers(query?: string): Array<{
    id: string;
    email: string;
    role: 'user';
    emailVerified: boolean;
    createdAt: string;
  }> {
    const normalized = (query ?? '').trim().toLowerCase();
    const rows = this.db
      .prepare(
        `SELECT id, email, role, email_verified_at, created_at
         FROM users
         WHERE role = 'user' AND (? = '' OR instr(lower(email), ?) > 0)
         ORDER BY created_at DESC
         LIMIT 50`
      )
      .all(normalized, normalized) as UserSearchRow[];
    return rows.map((row) => ({
      id: row.id,
      email: row.email,
      role: 'user',
      emailVerified: row.email_verified_at !== null,
      createdAt: row.created_at
    }));
  }

  listAuditLogs(limit = 100): AuditLogView[] {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, actor_user_id, action, target_type, target_id, metadata, created_at
         FROM audit_logs
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<{
      id: string;
      actor_user_id: string | null;
      action: string;
      target_type: string;
      target_id: string | null;
      metadata: string;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      actorUserId: row.actor_user_id,
      action: row.action,
      targetType: row.target_type,
      targetId: row.target_id,
      metadata: this.parseMetadata(row.metadata),
      createdAt: row.created_at
    }));
  }

  getModelRow(modelId: string): ModelConfigRow | undefined {
    return this.db.prepare('SELECT * FROM model_configs WHERE id = ?').get(modelId) as ModelConfigRow | undefined;
  }

  private getAdminModelRow(modelId: string): ModelConfigRow | undefined {
    return this.db
      .prepare("SELECT * FROM model_configs WHERE id = ? AND source IN ('system', 'admin_granted')")
      .get(modelId) as ModelConfigRow | undefined;
  }

  private getAdminModelView(modelId: string): AdminModelView {
    const row = this.getAdminModelRow(modelId);
    if (!row) {
      throw new AppError(404, 'MODEL_NOT_FOUND', '模型不存在。');
    }
    return this.toAdminModelView(row);
  }

  private toAdminModelView(row: ModelConfigRow): AdminModelView {
    const grants = this.db
      .prepare(
        `SELECT g.user_id, u.email, g.created_at
         FROM model_grants g
         JOIN users u ON u.id = g.user_id
         WHERE g.model_id = ?
         ORDER BY u.email COLLATE NOCASE`
      )
      .all(row.id) as Array<{ user_id: string; email: string; created_at: string }>;
    return {
      ...this.toAvailableModel(row),
      source: row.source as 'system' | 'admin_granted',
      baseUrl: row.base_url,
      version: row.version,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      grants: grants.map((grant) => ({
        userId: grant.user_id,
        email: grant.email,
        grantedAt: grant.created_at
      }))
    };
  }

  private toAvailableModel(row: ModelConfigRow): AvailableModel {
    return {
      modelId: row.id,
      source: row.source,
      name: row.name,
      providerModel: row.provider_model,
      contextWindow: row.context_window,
      maxOutput: row.max_output,
      inputPricePer1M: row.input_price_per_1m,
      outputPricePer1M: row.output_price_per_1m,
      keyMask: row.key_mask,
      hasKey: row.has_key === 1,
      enabled: row.enabled === 1,
      ...(row.source === 'user' ? { baseUrl: row.base_url } : {})
    };
  }

  private decryptRowKey(row: ModelConfigRow): string {
    if (!row.encrypted_api_key || !row.api_key_iv || !row.api_key_tag) {
      throw new AppError(400, 'MODEL_UNAVAILABLE', '该模型尚未配置密钥。');
    }
    try {
      return decryptSecret(
        {
          ciphertext: row.encrypted_api_key,
          iv: row.api_key_iv,
          tag: row.api_key_tag
        },
        this.config.encryptionKey
      );
    } catch {
      throw new AppError(500, 'MODEL_KEY_DECRYPT_FAILED', '模型凭据暂时无法使用，请联系管理员。');
    }
  }

  private async requireAdminPassword(adminUserId: string, password: string): Promise<void> {
    const user = await this.auth.verifyCurrentPassword(adminUserId, password);
    if (user.role !== 'admin') {
      throw new AppError(403, 'ADMIN_REQUIRED', '需要管理员权限。');
    }
  }

  private async validateUrl(raw: string): Promise<URL> {
    return validateModelBaseUrl(raw, { allowPrivate: this.config.allowPrivateModelUrls });
  }

  private validateDimensions(contextWindow: number, maxOutput: number): void {
    if (maxOutput >= contextWindow) {
      throw new AppError(400, 'INVALID_MODEL_DIMENSIONS', '最大输出必须小于上下文窗口。');
    }
  }

  private validateGrantUsers(userIds: string[]): string[] {
    const unique = [...new Set(userIds)];
    if (unique.length === 0) {
      return [];
    }
    const placeholders = unique.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT id FROM users WHERE role = 'user' AND id IN (${placeholders})`)
      .all(...unique) as Array<{ id: string }>;
    if (rows.length !== unique.length) {
      throw new AppError(400, 'INVALID_GRANT_USER', '授权用户不存在或不是普通账号。');
    }
    return unique;
  }

  private insertGrants(modelId: string, userIds: string[], adminUserId: string, now: string): void {
    const insert = this.db.prepare(
      'INSERT OR IGNORE INTO model_grants (model_id, user_id, granted_by, created_at) VALUES (?, ?, ?, ?)'
    );
    for (const userId of userIds) {
      insert.run(modelId, userId, adminUserId, now);
    }
  }

  private audit(
    actorUserId: string,
    action: string,
    targetType: string,
    targetId: string,
    metadata: Record<string, unknown>
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, action, target_type, target_id, metadata, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(newId(), actorUserId, action, targetType, targetId, JSON.stringify(metadata), this.clock.now());
  }

  private parseMetadata(raw: string): Record<string, unknown> {
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
}
