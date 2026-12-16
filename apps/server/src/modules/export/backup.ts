import {
  importBackupSchema,
  modelRefSchema,
  type AccountBackupV1,
  type BackupNode,
  type ExportResult,
  type ModelRef,
  type ModelSnapshot,
  type ModelSource
} from '@branch-chat/shared';
import { z } from 'zod';
import type { AuthService } from '../auth/service.js';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { newId } from '../infra/crypto.js';
import { AppError } from '../infra/errors.js';
import type { ModelCatalogService } from '../model-catalog/service.js';
import type { AppDatabase } from '../persistence/db.js';

export type ImportBackupInput = z.infer<typeof importBackupSchema>;

export interface ImportPreview {
  version: 1;
  exportedAt: string;
  threadCount: number;
  nodeCount: number;
  mergeNodeCount: number;
  sourceLinkCount: number;
  personalModelCount: number;
  interruptedGeneratingNodeCount: number;
  settings: {
    defaultModel: ModelRef | null;
    lastModel: ModelRef | null;
  };
  warnings: string[];
}

export interface ImportResult extends ImportPreview {
  importedAt: string;
}

interface ThreadRow {
  id: string;
  title: string;
  title_is_default: number;
  version: number;
  created_at: string;
  updated_at: string;
}

interface NodeRow {
  id: string;
  thread_id: string;
  parent_id: string | null;
  kind: 'message' | 'merge';
  title: string;
  question: string;
  answer: string;
  status: 'generating' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  model_snapshot: string;
  prompt_tokens: number | null;
  completion_tokens: number | null;
  tokens_estimated: number;
  cost_estimate: number | null;
  error_message: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  completed_at: string | null;
}

interface SourceRow {
  node_id: string;
  source_node_id: string;
  position: number;
}

interface SettingsRow {
  default_model_id: string | null;
  default_model_source: ModelSource | null;
  last_model_id: string | null;
  last_model_source: ModelSource | null;
}

interface PersonalModelRow {
  id: string;
  name: string;
  base_url: string;
  provider_model: string;
  context_window: number;
  max_output: number;
  input_price_per_1m: number | null;
  output_price_per_1m: number | null;
  enabled: number;
  version: number;
  created_at: string;
  updated_at: string;
}

interface ValidatedBackup {
  backup: AccountBackupV1;
  warnings: string[];
  threadIdMap: Map<string, string>;
  nodeIdMap: Map<string, string>;
  personalModelIdMap: Map<string, string>;
  resolvedSettings: AccountBackupV1['settings'];
  interruptedGeneratingCount: number;
}

const dateTimeSchema = z.string().datetime({ offset: true });
const priceSchema = z.number().min(0).max(100000).nullable();
const modelSnapshotSchema = z
  .object({
    modelId: z.string().uuid(),
    source: z.enum(['system', 'admin_granted', 'user']),
    name: z.string().min(1).max(80),
    providerModel: z.string().min(1).max(200),
    contextWindow: z.number().int().min(512).max(10_000_000),
    maxOutput: z.number().int().min(1).max(1_000_000),
    inputPricePer1M: priceSchema,
    outputPricePer1M: priceSchema
  })
  .refine((value) => value.maxOutput < value.contextWindow, {
    message: 'maxOutput must be less than contextWindow',
    path: ['maxOutput']
  });

const backupThreadSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1).max(80),
  titleIsDefault: z.boolean(),
  version: z.number().int().positive(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema
});

const backupNodeSchema = z.object({
  id: z.string().uuid(),
  threadId: z.string().uuid(),
  parentId: z.string().uuid().nullable(),
  kind: z.enum(['message', 'merge']),
  title: z.string().min(1).max(24),
  question: z.string().min(1).max(20000),
  answer: z.string(),
  status: z.enum(['generating', 'completed', 'stopped', 'failed', 'interrupted']),
  modelSnapshot: modelSnapshotSchema,
  promptTokens: z.number().int().min(0).nullable(),
  completionTokens: z.number().int().min(0).nullable(),
  tokensEstimated: z.boolean(),
  costEstimate: z.number().min(0).nullable(),
  errorMessage: z.string().nullable(),
  version: z.number().int().positive(),
  createdAt: dateTimeSchema,
  updatedAt: dateTimeSchema,
  startedAt: dateTimeSchema.nullable(),
  completedAt: dateTimeSchema.nullable(),
  sources: z.array(
    z.object({
      sourceNodeId: z.string().uuid(),
      position: z.number().int().min(0)
    })
  )
});

const backupPersonalModelSchema = z
  .object({
    id: z.string().uuid(),
    name: z.string().min(1).max(80),
    baseUrl: z.string().url().max(500),
    providerModel: z.string().min(1).max(200),
    contextWindow: z.number().int().min(512).max(10_000_000),
    maxOutput: z.number().int().min(1).max(1_000_000),
    inputPricePer1M: priceSchema,
    outputPricePer1M: priceSchema,
    enabled: z.boolean(),
    version: z.number().int().positive(),
    createdAt: dateTimeSchema,
    updatedAt: dateTimeSchema
  })
  .refine((value) => value.maxOutput < value.contextWindow, {
    message: 'maxOutput must be less than contextWindow',
    path: ['maxOutput']
  });

const accountBackupSchema = z.object({
  version: z.literal(1),
  exportedAt: dateTimeSchema,
  threads: z.array(backupThreadSchema),
  nodes: z.array(backupNodeSchema),
  settings: z.object({
    defaultModel: modelRefSchema.nullable(),
    lastModel: modelRefSchema.nullable()
  }),
  personalModels: z.array(backupPersonalModelSchema)
});

const MODEL_KEY_FIELDS = new Set([
  'apikey',
  'encryptedapikey',
  'apikeyiv',
  'apikeytag',
  'keymask',
  'haskey'
]);
const AUTH_SECRET_FIELDS = new Set([
  'password',
  'passwordhash',
  'token',
  'tokenhash',
  'csrftoken',
  'sessiontoken',
  'cookie'
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function normalizeFieldName(key: string): string {
  return key.toLowerCase().replace(/[_-]/g, '');
}

function scanSensitiveFields(value: unknown): { modelKey: boolean; authSecret: boolean } {
  const result = { modelKey: false, authSecret: false };
  const stack: unknown[] = [value];
  const seen = new Set<object>();
  while (stack.length > 0) {
    const current = stack.pop();
    if (typeof current !== 'object' || current === null || seen.has(current)) {
      continue;
    }
    seen.add(current);
    for (const [key, child] of Object.entries(current)) {
      const normalized = normalizeFieldName(key);
      if (MODEL_KEY_FIELDS.has(normalized)) {
        result.modelKey = true;
      }
      if (AUTH_SECRET_FIELDS.has(normalized)) {
        result.authSecret = true;
      }
      if (typeof child === 'object' && child !== null) {
        stack.push(child);
      }
    }
  }
  return result;
}

function addDuplicateIssues(ids: string[], label: string, issues: string[]): void {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }
  if (duplicates.size > 0) {
    issues.push(`备份文件包含重复的${label}。`);
  }
}

function assertSafeModelUrlSyntax(raw: string, issues: string[], modelName: string): void {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    issues.push(`个人模型“${modelName}”的服务地址格式无效。`);
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    issues.push(`个人模型“${modelName}”的服务地址只支持 HTTP 或 HTTPS。`);
  }
  if (url.username || url.password || url.search || url.hash) {
    issues.push(`个人模型“${modelName}”的服务地址包含不允许的凭据、查询参数或片段。`);
  }
}

function hasRelationshipCycle(nodes: BackupNode[], nodeIds: Set<string>): boolean {
  const adjacency = new Map<string, string[]>();
  for (const node of nodes) {
    const dependencies: string[] = [];
    if (node.parentId && nodeIds.has(node.parentId)) {
      dependencies.push(node.parentId);
    }
    for (const source of node.sources) {
      if (nodeIds.has(source.sourceNodeId)) {
        dependencies.push(source.sourceNodeId);
      }
    }
    adjacency.set(node.id, dependencies);
  }

  const state = new Map<string, 0 | 1 | 2>();
  const visit = (nodeId: string): boolean => {
    const current = state.get(nodeId) ?? 0;
    if (current === 1) {
      return true;
    }
    if (current === 2) {
      return false;
    }
    state.set(nodeId, 1);
    for (const dependency of adjacency.get(nodeId) ?? []) {
      if (visit(dependency)) {
        return true;
      }
    }
    state.set(nodeId, 2);
    return false;
  };

  for (const node of nodes) {
    if (visit(node.id)) {
      return true;
    }
  }
  return false;
}

function parentFirstOrder(nodes: BackupNode[]): BackupNode[] {
  const nodeById = new Map(nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const ordered: BackupNode[] = [];
  const visit = (node: BackupNode): void => {
    if (visited.has(node.id)) {
      return;
    }
    if (node.parentId) {
      const parent = nodeById.get(node.parentId);
      if (parent) {
        visit(parent);
      }
    }
    visited.add(node.id);
    ordered.push(node);
  };
  for (const node of nodes) {
    visit(node);
  }
  return ordered;
}

export class AccountBackupService {
  constructor(
    private readonly db: AppDatabase,
    private readonly auth: AuthService,
    private readonly catalog: ModelCatalogService,
    private readonly clock: Clock = systemClock
  ) {}

  exportBackup(userId: string): ExportResult {
    const exportedAt = this.clock.now();
    const threads = this.db
      .prepare('SELECT * FROM threads WHERE user_id = ? ORDER BY created_at, id')
      .all(userId) as ThreadRow[];
    const nodes = this.db
      .prepare('SELECT * FROM nodes WHERE user_id = ? ORDER BY thread_id, created_at, id')
      .all(userId) as NodeRow[];
    const sourceRows = this.db
      .prepare(
        `SELECT ns.node_id, ns.source_node_id, ns.position
         FROM node_sources ns
         JOIN nodes n ON n.id = ns.node_id
         WHERE n.user_id = ?
         ORDER BY ns.node_id, ns.position`
      )
      .all(userId) as SourceRow[];
    const settings = this.db
      .prepare('SELECT * FROM user_settings WHERE user_id = ?')
      .get(userId) as SettingsRow | undefined;
    const personalModels = this.db
      .prepare(
        `SELECT id, name, base_url, provider_model, context_window, max_output,
                input_price_per_1m, output_price_per_1m, enabled, version, created_at, updated_at
         FROM model_configs
         WHERE source = 'user' AND owner_user_id = ?
         ORDER BY created_at, id`
      )
      .all(userId) as PersonalModelRow[];

    const sourcesByNode = new Map<string, Array<{ sourceNodeId: string; position: number }>>();
    for (const row of sourceRows) {
      const list = sourcesByNode.get(row.node_id) ?? [];
      list.push({ sourceNodeId: row.source_node_id, position: row.position });
      sourcesByNode.set(row.node_id, list);
    }

    const backup: AccountBackupV1 = {
      version: 1,
      exportedAt,
      threads: threads.map((row) => ({
        id: row.id,
        title: row.title,
        titleIsDefault: row.title_is_default === 1,
        version: row.version,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      })),
      nodes: nodes.map((row) => ({
        id: row.id,
        threadId: row.thread_id,
        parentId: row.parent_id,
        kind: row.kind,
        title: row.title,
        question: row.question,
        answer: row.answer,
        status: row.status,
        modelSnapshot: JSON.parse(row.model_snapshot) as ModelSnapshot,
        promptTokens: row.prompt_tokens,
        completionTokens: row.completion_tokens,
        tokensEstimated: row.tokens_estimated === 1,
        costEstimate: row.cost_estimate,
        errorMessage: row.error_message,
        version: row.version,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        startedAt: row.started_at,
        completedAt: row.completed_at,
        sources: sourcesByNode.get(row.id) ?? []
      })),
      settings: {
        defaultModel: this.toModelRef(settings?.default_model_id ?? null, settings?.default_model_source ?? null),
        lastModel: this.toModelRef(settings?.last_model_id ?? null, settings?.last_model_source ?? null)
      },
      personalModels: personalModels.map((row) => ({
        id: row.id,
        name: row.name,
        baseUrl: row.base_url,
        providerModel: row.provider_model,
        contextWindow: row.context_window,
        maxOutput: row.max_output,
        inputPricePer1M: row.input_price_per_1m,
        outputPricePer1M: row.output_price_per_1m,
        enabled: row.enabled === 1,
        version: row.version,
        createdAt: row.created_at,
        updatedAt: row.updated_at
      }))
    };

    return {
      filename: `账号数据-账号备份-全部会话-${exportedAt.slice(0, 10)}.json`,
      content: `${JSON.stringify(backup, null, 2)}\n`,
      mimeType: 'application/json; charset=utf-8'
    };
  }

  previewImport(userId: string, backup: unknown): ImportPreview {
    return this.toImportPreview(this.validateBackup(userId, backup));
  }

  async importBackup(
    userId: string,
    input: ImportBackupInput,
    hooks?: { beforeReplace?: (userId: string) => void }
  ): Promise<ImportResult> {
    if (input.confirmReplace !== true) {
      throw new AppError(400, 'CONFIRMATION_REQUIRED', '导入备份需要明确确认替换当前账号数据。');
    }
    await this.auth.verifyCurrentPassword(userId, input.currentPassword);
    const validated = this.validateBackup(userId, input.backup);
    hooks?.beforeReplace?.(userId);
    const importedAt = this.clock.now();
    const { backup, threadIdMap, nodeIdMap, personalModelIdMap, resolvedSettings } = validated;
    const remapSetting = (ref: ModelRef | null): ModelRef | null => {
      if (!ref) {
        return null;
      }
      if (ref.source !== 'user') {
        return ref;
      }
      const mappedId = personalModelIdMap.get(ref.id);
      return mappedId ? { id: mappedId, source: 'user' } : null;
    };
    const importedDefaultModel = remapSetting(resolvedSettings.defaultModel);
    const importedLastModel = remapSetting(resolvedSettings.lastModel);

    this.db.transaction(() => {
      this.db
        .prepare("DELETE FROM model_configs WHERE source = 'user' AND owner_user_id = ?")
        .run(userId);
      this.db.prepare('DELETE FROM threads WHERE user_id = ?').run(userId);

      const insertModel = this.db.prepare(
        `INSERT INTO model_configs
         (id, source, owner_user_id, created_by, name, base_url, provider_model, context_window, max_output,
          input_price_per_1m, output_price_per_1m, encrypted_api_key, api_key_iv, api_key_tag, key_mask, has_key,
          enabled, version, created_at, updated_at)
         VALUES (?, 'user', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, 0, ?, ?, ?, ?)`
      );
      for (const model of backup.personalModels) {
        insertModel.run(
          personalModelIdMap.get(model.id)!,
          userId,
          userId,
          model.name,
          model.baseUrl,
          model.providerModel,
          model.contextWindow,
          model.maxOutput,
          model.inputPricePer1M,
          model.outputPricePer1M,
          model.enabled ? 1 : 0,
          model.version,
          model.createdAt,
          model.updatedAt
        );
      }

      const insertThread = this.db.prepare(
        `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const thread of backup.threads) {
        insertThread.run(
          threadIdMap.get(thread.id)!,
          userId,
          thread.title,
          thread.titleIsDefault ? 1 : 0,
          thread.version,
          thread.createdAt,
          thread.updatedAt
        );
      }

      const insertNode = this.db.prepare(
        `INSERT INTO nodes
         (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
          prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
          created_at, updated_at, started_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const node of parentFirstOrder(backup.nodes)) {
        const snapshot: ModelSnapshot =
          node.modelSnapshot.source === 'user'
            ? {
                ...node.modelSnapshot,
                modelId: personalModelIdMap.get(node.modelSnapshot.modelId) ?? node.modelSnapshot.modelId
              }
            : node.modelSnapshot;
        const status = node.status === 'generating' ? 'interrupted' : node.status;
        const errorMessage =
          node.status === 'generating'
            ? node.errorMessage ?? '导入时检测到未完成的生成任务，可原地重试。'
            : node.errorMessage;
        insertNode.run(
          nodeIdMap.get(node.id)!,
          threadIdMap.get(node.threadId)!,
          userId,
          node.parentId ? nodeIdMap.get(node.parentId)! : null,
          node.kind,
          node.title,
          node.question,
          node.answer,
          status,
          JSON.stringify(snapshot),
          node.promptTokens,
          node.completionTokens,
          node.tokensEstimated ? 1 : 0,
          node.costEstimate,
          errorMessage,
          node.version,
          node.createdAt,
          node.updatedAt,
          node.startedAt,
          node.completedAt
        );
      }

      const insertSource = this.db.prepare(
        'INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)'
      );
      for (const node of backup.nodes) {
        const sortedSources = [...node.sources].sort((left, right) => left.position - right.position);
        for (const source of sortedSources) {
          insertSource.run(
            nodeIdMap.get(node.id)!,
            nodeIdMap.get(source.sourceNodeId)!,
            source.position
          );
        }
      }

      this.db
        .prepare(
          `INSERT INTO user_settings
           (user_id, default_model_id, default_model_source, last_model_id, last_model_source, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET
             default_model_id = excluded.default_model_id,
             default_model_source = excluded.default_model_source,
             last_model_id = excluded.last_model_id,
             last_model_source = excluded.last_model_source,
             updated_at = excluded.updated_at`
        )
        .run(
          userId,
          importedDefaultModel?.id ?? null,
          importedDefaultModel?.source ?? null,
          importedLastModel?.id ?? null,
          importedLastModel?.source ?? null,
          importedAt
        );
    })();

    return {
      ...this.toImportPreview(validated),
      settings: {
        defaultModel: importedDefaultModel,
        lastModel: importedLastModel
      },
      importedAt
    };
  }

  private validateBackup(userId: string, raw: unknown): ValidatedBackup {
    if (!isRecord(raw)) {
      throw new AppError(400, 'INVALID_BACKUP', '备份文件结构无效。');
    }
    if (!('version' in raw)) {
      throw new AppError(400, 'INVALID_BACKUP', '备份文件缺少版本信息。');
    }
    if (raw.version !== 1) {
      throw new AppError(400, 'UNSUPPORTED_BACKUP_VERSION', '仅支持版本 1 的账号备份文件。', {
        supportedVersions: [1]
      });
    }

    const parsed = accountBackupSchema.safeParse(raw);
    if (!parsed.success) {
      throw new AppError(400, 'INVALID_BACKUP', '备份文件结构校验失败。', {
        issues: parsed.error.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message
        }))
      });
    }
    const backup: AccountBackupV1 = parsed.data;
    const warnings: string[] = [];
    const sensitiveFields = scanSensitiveFields(raw);
    if (sensitiveFields.modelKey) {
      warnings.push('备份文件包含模型密钥字段，已忽略且不会覆盖当前密钥。');
    }
    if (sensitiveFields.authSecret) {
      warnings.push('备份文件包含登录凭据字段，已忽略。');
    }
    if (backup.personalModels.length > 0) {
      warnings.push('个人模型配置已恢复，密钥需重新填写后才能使用。');
    }

    const issues: string[] = [];
    addDuplicateIssues(backup.threads.map((thread) => thread.id), '会话', issues);
    addDuplicateIssues(backup.nodes.map((node) => node.id), '节点', issues);
    addDuplicateIssues(backup.personalModels.map((model) => model.id), '个人模型', issues);

    const threadIds = new Set(backup.threads.map((thread) => thread.id));
    const nodeById = new Map(backup.nodes.map((node) => [node.id, node]));
    const rootCounts = new Map<string, number>();

    for (const model of backup.personalModels) {
      assertSafeModelUrlSyntax(model.baseUrl, issues, model.name);
    }

    for (const node of backup.nodes) {
      if (!threadIds.has(node.threadId)) {
        issues.push(`节点 ${node.id} 引用了不存在的会话。`);
      }
      if (node.parentId) {
        const parent = nodeById.get(node.parentId);
        if (!parent) {
          issues.push(`节点 ${node.id} 引用了不存在的父节点。`);
        } else if (parent.threadId !== node.threadId) {
          issues.push(`节点 ${node.id} 的父节点不属于同一会话。`);
        } else if (parent.status !== 'completed') {
          issues.push(`节点 ${node.id} 的父节点不是已完成状态。`);
        }
      } else if (node.kind === 'message') {
        rootCounts.set(node.threadId, (rootCounts.get(node.threadId) ?? 0) + 1);
      }

      if (node.kind === 'merge' && node.parentId !== null) {
        issues.push(`合并节点 ${node.id} 不能设置父节点。`);
      }
      if (node.kind === 'message' && node.sources.length > 0) {
        issues.push(`普通节点 ${node.id} 不能包含合并来源。`);
      }
      if (node.kind === 'merge' && node.sources.length < 2) {
        issues.push(`合并节点 ${node.id} 至少需要两个来源。`);
      }

      const sourceIds = node.sources.map((source) => source.sourceNodeId);
      if (new Set(sourceIds).size !== sourceIds.length) {
        issues.push(`节点 ${node.id} 包含重复的合并来源。`);
      }
      const sortedSources = [...node.sources].sort((left, right) => left.position - right.position);
      for (let index = 0; index < sortedSources.length; index += 1) {
        if (sortedSources[index].position !== index) {
          issues.push(`节点 ${node.id} 的来源顺序编号不连续。`);
          break;
        }
      }
      for (const source of node.sources) {
        const sourceNode = nodeById.get(source.sourceNodeId);
        if (!sourceNode) {
          issues.push(`节点 ${node.id} 引用了不存在的合并来源。`);
        } else if (sourceNode.threadId !== node.threadId) {
          issues.push(`节点 ${node.id} 的合并来源不属于同一会话。`);
        } else if (sourceNode.status !== 'completed') {
          issues.push(`节点 ${node.id} 的合并来源不是已完成状态。`);
        }
      }
    }

    for (const count of rootCounts.values()) {
      if (count > 1) {
        issues.push('同一会话中存在多个普通根节点。');
      }
    }
    if (hasRelationshipCycle(backup.nodes, new Set(nodeById.keys()))) {
      issues.push('节点父子或合并来源关系存在环。');
    }
    if (issues.length > 0) {
      throw new AppError(400, 'INVALID_BACKUP', '备份文件校验失败。', { issues });
    }

    const threadIdMap = new Map(backup.threads.map((thread) => [thread.id, newId()]));
    const nodeIdMap = new Map(backup.nodes.map((node) => [node.id, newId()]));
    const personalModelIdMap = new Map(backup.personalModels.map((model) => [model.id, newId()]));
    const availableSystemModels = new Set(
      this.catalog
        .listAvailableModels(userId)
        .filter((model) => model.source !== 'user')
        .map((model) => `${model.source}:${model.modelId}`)
    );

    const resolveSetting = (ref: ModelRef | null, label: string): ModelRef | null => {
      if (!ref) {
        return null;
      }
      if (ref.source === 'user') {
        if (personalModelIdMap.has(ref.id)) {
          return ref;
        }
        warnings.push(`${label}引用的个人模型不存在，已清除该设置。`);
        return null;
      }
      if (availableSystemModels.has(`${ref.source}:${ref.id}`)) {
        return ref;
      }
      warnings.push(`${label}引用的模型当前不可用，已清除该设置。`);
      return null;
    };

    const resolvedSettings = {
      defaultModel: resolveSetting(backup.settings.defaultModel, '默认模型'),
      lastModel: resolveSetting(backup.settings.lastModel, '上次使用模型')
    };
    const interruptedGeneratingCount = backup.nodes.filter((node) => node.status === 'generating').length;
    if (interruptedGeneratingCount > 0) {
      warnings.push(
        `备份中包含 ${interruptedGeneratingCount} 个生成中节点，导入后将标记为已中断并可原地重试。`
      );
    }

    return {
      backup,
      warnings,
      threadIdMap,
      nodeIdMap,
      personalModelIdMap,
      resolvedSettings,
      interruptedGeneratingCount
    };
  }

  private toImportPreview(validated: ValidatedBackup): ImportPreview {
    return {
      version: 1,
      exportedAt: validated.backup.exportedAt,
      threadCount: validated.backup.threads.length,
      nodeCount: validated.backup.nodes.length,
      mergeNodeCount: validated.backup.nodes.filter((node) => node.kind === 'merge').length,
      sourceLinkCount: validated.backup.nodes.reduce((sum, node) => sum + node.sources.length, 0),
      personalModelCount: validated.backup.personalModels.length,
      interruptedGeneratingNodeCount: validated.interruptedGeneratingCount,
      settings: validated.resolvedSettings,
      warnings: [...validated.warnings]
    };
  }

  private toModelRef(id: string | null, source: ModelSource | null): ModelRef | null {
    if (!id || !source) {
      return null;
    }
    return { id, source };
  }
}
