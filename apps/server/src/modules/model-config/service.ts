import type { z } from 'zod';
import {
  createModelConfigSchema,
  deleteModelConfigSchema,
  testModelConfigSchema,
  updateModelConfigSchema,
  type ModelRef,
  type ModelSource,
  type UserModelConfigView,
  type UserSettingsView
} from '@branch-chat/shared';
import type { AppConfig } from '../infra/config.js';
import type { AppDatabase } from '../persistence/db.js';
import type { AuthService } from '../auth/service.js';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { AppError } from '../infra/errors.js';
import { decryptSecret, encryptSecret, maskSecret, newId } from '../infra/crypto.js';
import { validateModelBaseUrl } from '../infra/url-security.js';
import type { ModelCatalogService } from '../model-catalog/service.js';
import type { ModelClient } from '../model-catalog/client.js';

export type CreateUserModelInput = z.infer<typeof createModelConfigSchema>;
export type UpdateUserModelInput = z.infer<typeof updateModelConfigSchema>;
export type DeleteUserModelInput = z.infer<typeof deleteModelConfigSchema>;
export type TestUserModelInput = z.infer<typeof testModelConfigSchema>;

interface UserModelRow {
  id: string;
  source: 'user';
  owner_user_id: string;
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

interface SettingsRow {
  default_model_id: string | null;
  default_model_source: ModelSource | null;
  last_model_id: string | null;
  last_model_source: ModelSource | null;
}

export class ModelConfigService {
  constructor(
    private readonly db: AppDatabase,
    private readonly config: AppConfig,
    private readonly auth: AuthService,
    private readonly catalog: ModelCatalogService,
    private readonly modelClient: ModelClient,
    private readonly clock: Clock = systemClock
  ) {}

  listUserModels(userId: string): UserModelConfigView[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM model_configs
         WHERE source = 'user' AND owner_user_id = ?
         ORDER BY name COLLATE NOCASE, created_at`
      )
      .all(userId) as UserModelRow[];
    return rows.map((row) => this.toUserModelView(row));
  }

  getUserModel(userId: string, modelId: string): UserModelConfigView {
    return this.toUserModelView(this.findOwnedRow(userId, modelId));
  }

  async createUserModel(userId: string, input: CreateUserModelInput): Promise<UserModelConfigView> {
    await this.auth.verifyCurrentPassword(userId, input.currentPassword);
    const name = input.name.trim();
    const providerModel = input.providerModel.trim();
    const apiKey = input.apiKey.trim();
    this.validateModelText(name, providerModel);
    this.validateApiKey(apiKey);
    this.validateDimensions(input.contextWindow, input.maxOutput);
    const baseUrl = await this.validateUrl(input.baseUrl);
    const encrypted = encryptSecret(apiKey, this.config.encryptionKey);
    const now = this.clock.now();
    const modelId = newId();

    this.db
      .prepare(
        `INSERT INTO model_configs
         (id, source, owner_user_id, created_by, name, base_url, provider_model, context_window, max_output,
          input_price_per_1m, output_price_per_1m, encrypted_api_key, api_key_iv, api_key_tag, key_mask, has_key,
          enabled, version, created_at, updated_at)
         VALUES (?, 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)`
      )
      .run(
        modelId,
        userId,
        userId,
        name,
        baseUrl,
        providerModel,
        input.contextWindow,
        input.maxOutput,
        input.inputPricePer1M ?? null,
        input.outputPricePer1M ?? null,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
        maskSecret(apiKey),
        input.enabled === false ? 0 : 1,
        now,
        now
      );

    return this.getUserModel(userId, modelId);
  }

  async updateUserModel(
    userId: string,
    modelId: string,
    input: UpdateUserModelInput
  ): Promise<UserModelConfigView> {
    const existing = this.findOwnedRow(userId, modelId);
    if (existing.version !== input.version) {
      throw new AppError(409, 'VERSION_CONFLICT', '模型配置已在其他位置更新，请刷新后重试。');
    }

    if (input.apiKey !== undefined) {
      if (!input.currentPassword) {
        throw new AppError(401, 'REAUTH_REQUIRED', '替换密钥需要重新验证当前密码。');
      }
      await this.auth.verifyCurrentPassword(userId, input.currentPassword);
    }

    const name = input.name?.trim() ?? existing.name;
    const providerModel = input.providerModel?.trim() ?? existing.provider_model;
    this.validateModelText(name, providerModel);
    const contextWindow = input.contextWindow ?? existing.context_window;
    const maxOutput = input.maxOutput ?? existing.max_output;
    this.validateDimensions(contextWindow, maxOutput);
    const baseUrl = input.baseUrl !== undefined ? await this.validateUrl(input.baseUrl) : existing.base_url;

    let encrypted = {
      ciphertext: existing.encrypted_api_key,
      iv: existing.api_key_iv,
      tag: existing.api_key_tag
    };
    let keyMask = existing.key_mask;
    let hasKey = existing.has_key;
    if (input.apiKey !== undefined) {
      const apiKey = input.apiKey.trim();
      this.validateApiKey(apiKey);
      const nextEncrypted = encryptSecret(apiKey, this.config.encryptionKey);
      encrypted = {
        ciphertext: nextEncrypted.ciphertext,
        iv: nextEncrypted.iv,
        tag: nextEncrypted.tag
      };
      keyMask = maskSecret(apiKey);
      hasKey = 1;
    }

    const now = this.clock.now();
    const result = this.db
      .prepare(
        `UPDATE model_configs
         SET name = ?, base_url = ?, provider_model = ?, context_window = ?, max_output = ?,
             input_price_per_1m = ?, output_price_per_1m = ?, encrypted_api_key = ?, api_key_iv = ?,
             api_key_tag = ?, key_mask = ?, has_key = ?, enabled = ?, version = version + 1, updated_at = ?
         WHERE id = ? AND source = 'user' AND owner_user_id = ? AND version = ?`
      )
      .run(
        name,
        baseUrl,
        providerModel,
        contextWindow,
        maxOutput,
        input.inputPricePer1M === undefined ? existing.input_price_per_1m : input.inputPricePer1M,
        input.outputPricePer1M === undefined ? existing.output_price_per_1m : input.outputPricePer1M,
        encrypted.ciphertext,
        encrypted.iv,
        encrypted.tag,
        keyMask,
        hasKey,
        input.enabled === undefined ? existing.enabled : input.enabled ? 1 : 0,
        now,
        modelId,
        userId,
        input.version
      );
    if (result.changes === 0) {
      throw new AppError(409, 'VERSION_CONFLICT', '模型配置已在其他位置更新，请刷新后重试。');
    }

    return this.getUserModel(userId, modelId);
  }

  async deleteUserModel(userId: string, modelId: string, input: DeleteUserModelInput): Promise<void> {
    await this.auth.verifyCurrentPassword(userId, input.currentPassword);
    const existing = this.findOwnedRow(userId, modelId);
    if (existing.version !== input.version) {
      throw new AppError(409, 'VERSION_CONFLICT', '模型配置已在其他位置更新，请刷新后重试。');
    }

    const now = this.clock.now();
    this.db.transaction(() => {
      const result = this.db
        .prepare(
          `DELETE FROM model_configs
           WHERE id = ? AND source = 'user' AND owner_user_id = ? AND version = ?`
        )
        .run(modelId, userId, input.version);
      if (result.changes === 0) {
        throw new AppError(409, 'VERSION_CONFLICT', '模型配置已在其他位置更新，请刷新后重试。');
      }

      const settings = this.getRawSettings(userId);
      if (!settings) {
        return;
      }
      const clearDefault = settings.default_model_id === modelId && settings.default_model_source === 'user';
      const clearLast = settings.last_model_id === modelId && settings.last_model_source === 'user';
      this.db
        .prepare(
          `UPDATE user_settings
           SET default_model_id = ?, default_model_source = ?, last_model_id = ?, last_model_source = ?, updated_at = ?
           WHERE user_id = ?`
        )
        .run(
          clearDefault ? null : settings.default_model_id,
          clearDefault ? null : settings.default_model_source,
          clearLast ? null : settings.last_model_id,
          clearLast ? null : settings.last_model_source,
          now,
          userId
        );
    })();
  }

  async testConnection(userId: string, input: TestUserModelInput): Promise<{ ok: true }> {
    if (input.source !== undefined && input.source !== 'user') {
      throw new AppError(400, 'INVALID_MODEL_SOURCE', '只能测试个人模型配置。');
    }

    let baseUrl: string;
    let apiKey: string;
    let providerModel: string;

    if (input.modelConfigId) {
      const row = this.findOwnedRow(userId, input.modelConfigId);
      if (row.has_key !== 1 || !row.encrypted_api_key || !row.api_key_iv || !row.api_key_tag) {
        throw new AppError(400, 'MODEL_UNAVAILABLE', '该模型尚未配置密钥。');
      }
      baseUrl = await this.validateUrl(row.base_url);
      apiKey = this.decryptRowKey(row);
      providerModel = row.provider_model;
      this.validateDimensions(input.contextWindow ?? row.context_window, input.maxOutput ?? row.max_output);
    } else {
      if (!input.baseUrl || !input.providerModel || !input.apiKey) {
        throw new AppError(400, 'VALIDATION_ERROR', '请提供完整的模型配置。');
      }
      baseUrl = await this.validateUrl(input.baseUrl);
      apiKey = input.apiKey.trim();
      providerModel = input.providerModel.trim();
      this.validateModelText('connection-test', providerModel);
      this.validateApiKey(apiKey);
      if (input.contextWindow !== undefined || input.maxOutput !== undefined) {
        if (input.contextWindow === undefined || input.maxOutput === undefined) {
          throw new AppError(400, 'VALIDATION_ERROR', '连接测试需要同时提供上下文窗口和最大输出。');
        }
        this.validateDimensions(input.contextWindow, input.maxOutput);
      }
    }

    try {
      await this.modelClient.testConnection({ baseUrl, apiKey, model: providerModel });
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }
      throw new AppError(400, 'MODEL_CONNECTION_FAILED', '模型连接测试失败，请检查配置。');
    }
    return { ok: true };
  }

  getSettings(userId: string): UserSettingsView {
    const settings = this.getRawSettings(userId);
    if (!settings) {
      return { defaultModel: null, lastModel: null };
    }
    return {
      defaultModel: this.toModelRef(settings.default_model_id, settings.default_model_source),
      lastModel: this.toModelRef(settings.last_model_id, settings.last_model_source)
    };
  }

  setDefaultModel(userId: string, defaultModel: ModelRef | null): UserSettingsView {
    if (defaultModel) {
      this.ensureModelAvailable(userId, defaultModel);
    }
    const now = this.clock.now();
    this.db
      .prepare(
        `INSERT INTO user_settings
         (user_id, default_model_id, default_model_source, last_model_id, last_model_source, updated_at)
         VALUES (?, ?, ?, NULL, NULL, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           default_model_id = excluded.default_model_id,
           default_model_source = excluded.default_model_source,
           updated_at = excluded.updated_at`
      )
      .run(userId, defaultModel?.id ?? null, defaultModel?.source ?? null, now);
    return this.getSettings(userId);
  }

  setLastModel(userId: string, lastModel: ModelRef | null): UserSettingsView {
    if (lastModel) {
      this.ensureModelAvailable(userId, lastModel);
    }
    const now = this.clock.now();
    this.db
      .prepare(
        `INSERT INTO user_settings
         (user_id, default_model_id, default_model_source, last_model_id, last_model_source, updated_at)
         VALUES (?, NULL, NULL, ?, ?, ?)
         ON CONFLICT(user_id) DO UPDATE SET
           last_model_id = excluded.last_model_id,
           last_model_source = excluded.last_model_source,
           updated_at = excluded.updated_at`
      )
      .run(userId, lastModel?.id ?? null, lastModel?.source ?? null, now);
    return this.getSettings(userId);
  }

  private findOwnedRow(userId: string, modelId: string): UserModelRow {
    const row = this.db
      .prepare(
        `SELECT * FROM model_configs
         WHERE id = ? AND source = 'user' AND owner_user_id = ?`
      )
      .get(modelId, userId) as UserModelRow | undefined;
    if (!row) {
      throw new AppError(404, 'MODEL_NOT_FOUND', '模型配置不存在。');
    }
    return row;
  }

  private getRawSettings(userId: string): SettingsRow | undefined {
    return this.db
      .prepare(
        `SELECT default_model_id, default_model_source, last_model_id, last_model_source
         FROM user_settings
         WHERE user_id = ?`
      )
      .get(userId) as SettingsRow | undefined;
  }

  private toModelRef(id: string | null, source: ModelSource | null): ModelRef | null {
    return id && source ? { id, source } : null;
  }

  private toUserModelView(row: UserModelRow): UserModelConfigView {
    return {
      modelId: row.id,
      source: 'user',
      name: row.name,
      providerModel: row.provider_model,
      contextWindow: row.context_window,
      maxOutput: row.max_output,
      inputPricePer1M: row.input_price_per_1m,
      outputPricePer1M: row.output_price_per_1m,
      keyMask: row.key_mask,
      hasKey: row.has_key === 1,
      baseUrl: row.base_url,
      enabled: row.enabled === 1,
      version: row.version
    };
  }

  private decryptRowKey(row: UserModelRow): string {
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

  private ensureModelAvailable(userId: string, modelRef: ModelRef): void {
    const available = this.catalog.listAvailableModels(userId);
    if (!available.some((model) => model.modelId === modelRef.id && model.source === modelRef.source)) {
      throw new AppError(400, 'MODEL_UNAVAILABLE', '所选模型当前不可用，请改选其他可用模型。');
    }
  }

  private async validateUrl(raw: string): Promise<string> {
    const url = await validateModelBaseUrl(raw, { allowPrivate: this.config.allowPrivateModelUrls });
    return url.toString().replace(/\/+$/, '');
  }

  private validateModelText(name: string, providerModel: string): void {
    if (!name || !providerModel) {
      throw new AppError(400, 'VALIDATION_ERROR', '模型名称和模型标识不能为空。');
    }
  }

  private validateDimensions(contextWindow: number, maxOutput: number): void {
    if (maxOutput >= contextWindow) {
      throw new AppError(400, 'INVALID_MODEL_DIMENSIONS', '最大输出必须小于上下文窗口。');
    }
  }

  private validateApiKey(apiKey: string): void {
    if (!apiKey) {
      throw new AppError(400, 'VALIDATION_ERROR', '模型密钥不能为空。');
    }
  }
}
