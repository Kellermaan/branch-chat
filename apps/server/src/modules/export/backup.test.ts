import { describe, expect, it } from 'vitest';
import type { AccountBackupV1, ModelSnapshot } from '@branch-chat/shared';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { newId } from '../infra/crypto.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { AccountBackupService } from './backup.js';

const FIXED_NOW = '2026-12-16T08:30:00.000Z';

const fakeModelClient: ModelClient = {
  async complete() {
    throw new Error('Model completion is not used in backup tests.');
  },
  async testConnection() {
    return undefined;
  }
};

async function registerVerified(auth: AuthService, email: string) {
  const registration = await auth.register({ email, password: 'password-12345' });
  return auth.verifyEmail(registration.verificationToken!);
}

interface NodeSeedInput {
  userId: string;
  threadId: string;
  parentId?: string | null;
  kind?: 'message' | 'merge';
  title: string;
  question: string;
  answer: string;
  status?: 'generating' | 'completed' | 'stopped' | 'failed' | 'interrupted';
  modelSnapshot: ModelSnapshot;
  promptTokens?: number | null;
  completionTokens?: number | null;
  tokensEstimated?: boolean;
  costEstimate?: number | null;
  errorMessage?: string | null;
  version?: number;
  createdAt: string;
  updatedAt?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  sources?: Array<{ sourceNodeId: string; position: number }>;
}

function insertNode(db: ReturnType<typeof createInMemoryDatabase>, input: NodeSeedInput): string {
  const id = newId();
  const status = input.status ?? 'completed';
  db.prepare(
    `INSERT INTO nodes
     (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
      prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
      created_at, updated_at, started_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.threadId,
    input.userId,
    input.parentId ?? null,
    input.kind ?? 'message',
    input.title,
    input.question,
    input.answer,
    status,
    JSON.stringify(input.modelSnapshot),
    input.promptTokens ?? null,
    input.completionTokens ?? null,
    input.tokensEstimated === false ? 0 : 1,
    input.costEstimate ?? null,
    input.errorMessage ?? null,
    input.version ?? 1,
    input.createdAt,
    input.updatedAt ?? input.createdAt,
    input.startedAt === undefined ? (status === 'completed' ? input.createdAt : null) : input.startedAt,
    input.completedAt === undefined ? (status === 'completed' ? input.createdAt : null) : input.completedAt
  );
  for (const source of input.sources ?? []) {
    db.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)').run(
      id,
      source.sourceNodeId,
      source.position
    );
  }
  return id;
}

function snapshotAccount(db: ReturnType<typeof createInMemoryDatabase>, userId: string) {
  return {
    threads: db.prepare('SELECT * FROM threads WHERE user_id = ? ORDER BY id').all(userId),
    nodes: db.prepare('SELECT * FROM nodes WHERE user_id = ? ORDER BY id').all(userId),
    sources: db
      .prepare(
        `SELECT ns.*
         FROM node_sources ns
         JOIN nodes n ON n.id = ns.node_id
         WHERE n.user_id = ?
         ORDER BY ns.node_id, ns.position`
      )
      .all(userId),
    models: db
      .prepare("SELECT * FROM model_configs WHERE source = 'user' AND owner_user_id = ? ORDER BY id")
      .all(userId),
    settings: db.prepare('SELECT * FROM user_settings WHERE user_id = ?').all(userId)
  };
}

async function createFixture() {
  const db = createInMemoryDatabase();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    ALLOW_PRIVATE_MODEL_URLS: 'true'
  });
  const auth = new AuthService(db, config, new MemoryEmailSender());
  const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
  const userA = await registerVerified(auth, 'usera@example.com');
  const userB = await registerVerified(auth, 'userb@example.com');
  const clock = { now: () => FIXED_NOW };
  const catalog = new ModelCatalogService(db, config, auth, clock);
  const modelConfig = new ModelConfigService(db, config, auth, catalog, fakeModelClient, clock);
  const backupService = new AccountBackupService(db, auth, catalog, clock);

  const systemModel = await catalog.createAdminModel(admin.id, {
    name: 'System Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'system-model',
    contextWindow: 64000,
    maxOutput: 4096,
    inputPricePer1M: 1,
    outputPricePer1M: 4,
    apiKey: 'sk-system-secret',
    currentPassword: 'admin-password-123',
    source: 'system'
  });
  const sharedModel = await catalog.createAdminModel(admin.id, {
    name: 'Shared Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'shared-model',
    contextWindow: 32000,
    maxOutput: 4096,
    apiKey: 'sk-shared-secret',
    currentPassword: 'admin-password-123',
    source: 'admin_granted',
    grantedUserIds: [userA.id, userB.id]
  });
  const personalModel = await modelConfig.createUserModel(userA.id, {
    name: 'Personal Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'personal-model',
    contextWindow: 16000,
    maxOutput: 2048,
    inputPricePer1M: 1.5,
    outputPricePer1M: 6,
    apiKey: 'sk-personal-secret',
    currentPassword: 'password-12345'
  });

  const systemSnapshot: ModelSnapshot = {
    modelId: systemModel.modelId,
    source: 'system',
    name: systemModel.name,
    providerModel: systemModel.providerModel,
    contextWindow: systemModel.contextWindow,
    maxOutput: systemModel.maxOutput,
    inputPricePer1M: systemModel.inputPricePer1M,
    outputPricePer1M: systemModel.outputPricePer1M
  };
  const sharedSnapshot: ModelSnapshot = {
    modelId: sharedModel.modelId,
    source: 'admin_granted',
    name: sharedModel.name,
    providerModel: sharedModel.providerModel,
    contextWindow: sharedModel.contextWindow,
    maxOutput: sharedModel.maxOutput,
    inputPricePer1M: sharedModel.inputPricePer1M,
    outputPricePer1M: sharedModel.outputPricePer1M
  };
  const personalSnapshot: ModelSnapshot = {
    modelId: personalModel.modelId,
    source: 'user',
    name: personalModel.name,
    providerModel: personalModel.providerModel,
    contextWindow: personalModel.contextWindow,
    maxOutput: personalModel.maxOutput,
    inputPricePer1M: personalModel.inputPricePer1M,
    outputPricePer1M: personalModel.outputPricePer1M
  };

  const threadOneId = newId();
  const threadTwoId = newId();
  db.prepare(
    `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
     VALUES (?, ?, ?, 0, 4, ?, ?)`
  ).run(
    threadOneId,
    userA.id,
    'Backup Thread',
    '2026-12-15T01:00:00.000Z',
    '2026-12-15T02:00:00.000Z'
  );
  db.prepare(
    `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
     VALUES (?, ?, ?, 1, 2, ?, ?)`
  ).run(
    threadTwoId,
    userA.id,
    'Generating Thread',
    '2026-12-15T02:00:00.000Z',
    '2026-12-15T02:10:00.000Z'
  );

  const rootId = insertNode(db, {
    userId: userA.id,
    threadId: threadOneId,
    title: 'Root',
    question: 'Root question',
    answer: 'Root answer',
    modelSnapshot: systemSnapshot,
    promptTokens: 50,
    completionTokens: 20,
    version: 2,
    createdAt: '2026-12-15T01:01:00.000Z'
  });
  const branchAId = insertNode(db, {
    userId: userA.id,
    threadId: threadOneId,
    parentId: rootId,
    title: 'Branch A',
    question: 'Branch A question',
    answer: 'Branch A answer',
    modelSnapshot: systemSnapshot,
    createdAt: '2026-12-15T01:02:00.000Z'
  });
  const branchBId = insertNode(db, {
    userId: userA.id,
    threadId: threadOneId,
    parentId: rootId,
    title: 'Branch B',
    question: 'Branch B question',
    answer: 'Branch B answer',
    modelSnapshot: systemSnapshot,
    createdAt: '2026-12-15T01:03:00.000Z'
  });
  const mergeId = insertNode(db, {
    userId: userA.id,
    threadId: threadOneId,
    kind: 'merge',
    title: 'Merge AB',
    question: 'Merge A and B',
    answer: 'Merged answer',
    modelSnapshot: sharedSnapshot,
    promptTokens: 80,
    completionTokens: 30,
    tokensEstimated: false,
    costEstimate: 0.0123,
    createdAt: '2026-12-15T01:04:00.000Z',
    sources: [
      { sourceNodeId: branchBId, position: 0 },
      { sourceNodeId: branchAId, position: 1 }
    ]
  });
  insertNode(db, {
    userId: userA.id,
    threadId: threadOneId,
    parentId: mergeId,
    title: 'Merge Child',
    question: 'Continue merged answer',
    answer: 'Child answer',
    modelSnapshot: personalSnapshot,
    promptTokens: 123,
    completionTokens: 45,
    tokensEstimated: false,
    costEstimate: 0.123,
    createdAt: '2026-12-15T01:05:00.000Z'
  });
  insertNode(db, {
    userId: userA.id,
    threadId: threadOneId,
    parentId: rootId,
    title: 'Stopped Branch',
    question: 'Stopped question',
    answer: 'Partial stopped answer',
    status: 'stopped',
    modelSnapshot: systemSnapshot,
    errorMessage: 'Generation stopped by user',
    version: 3,
    createdAt: '2026-12-15T01:06:00.000Z',
    startedAt: '2026-12-15T01:06:00.000Z',
    completedAt: null
  });
  const secondRootId = insertNode(db, {
    userId: userA.id,
    threadId: threadTwoId,
    title: 'Second Root',
    question: 'Second root question',
    answer: 'Second root answer',
    modelSnapshot: systemSnapshot,
    createdAt: '2026-12-15T02:01:00.000Z'
  });
  insertNode(db, {
    userId: userA.id,
    threadId: threadTwoId,
    parentId: secondRootId,
    title: 'Generating Node',
    question: 'Generating question',
    answer: 'Partial streamed answer',
    status: 'generating',
    modelSnapshot: sharedSnapshot,
    createdAt: '2026-12-15T02:02:00.000Z',
    startedAt: '2026-12-15T02:02:00.000Z',
    completedAt: null
  });

  modelConfig.setDefaultModel(userA.id, { id: personalModel.modelId, source: 'user' });
  modelConfig.setLastModel(userA.id, { id: sharedModel.modelId, source: 'admin_granted' });

  const otherThreadId = newId();
  db.prepare(
    `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
     VALUES (?, ?, ?, 0, 1, ?, ?)`
  ).run(
    otherThreadId,
    userB.id,
    'Other Thread',
    '2026-12-15T03:00:00.000Z',
    '2026-12-15T03:00:00.000Z'
  );
  insertNode(db, {
    userId: userB.id,
    threadId: otherThreadId,
    title: 'Other Node',
    question: 'Other question',
    answer: 'Other answer',
    modelSnapshot: systemSnapshot,
    createdAt: '2026-12-15T03:01:00.000Z'
  });

  return {
    db,
    auth,
    admin,
    userA,
    userB,
    catalog,
    modelConfig,
    backupService,
    systemModel,
    sharedModel,
    personalModel,
    threadOneId,
    threadTwoId,
    otherThreadId
  };
}

function parseBackup(content: string): AccountBackupV1 {
  return JSON.parse(content) as AccountBackupV1;
}

describe('AccountBackupService', () => {
  it('exports all account workspace data without credentials or authorization records', async () => {
    const { userA, backupService } = await createFixture();
    const result = backupService.exportBackup(userA.id);
    const backup = parseBackup(result.content);

    expect(result.filename).toBe('账号数据-账号备份-全部会话-2026-12-16.json');
    expect(result.mimeType).toBe('application/json; charset=utf-8');
    expect(Object.keys(backup).sort()).toEqual([
      'exportedAt',
      'nodes',
      'personalModels',
      'settings',
      'threads',
      'version'
    ]);
    expect(backup.version).toBe(1);
    expect(backup.exportedAt).toBe(FIXED_NOW);
    expect(backup.threads.map((thread) => thread.title)).toEqual(['Backup Thread', 'Generating Thread']);
    expect(backup.threads[0]).toMatchObject({ titleIsDefault: false, version: 4 });
    expect(backup.threads[1]).toMatchObject({ titleIsDefault: true, version: 2 });
    expect(backup.nodes).toHaveLength(8);

    const merge = backup.nodes.find((node) => node.title === 'Merge AB')!;
    expect(merge.kind).toBe('merge');
    expect(merge.sources).toEqual([
      { sourceNodeId: backup.nodes.find((node) => node.title === 'Branch B')!.id, position: 0 },
      { sourceNodeId: backup.nodes.find((node) => node.title === 'Branch A')!.id, position: 1 }
    ]);

    const child = backup.nodes.find((node) => node.title === 'Merge Child')!;
    expect(child).toMatchObject({
      promptTokens: 123,
      completionTokens: 45,
      tokensEstimated: false,
      costEstimate: 0.123,
      version: 1
    });
    expect(child.modelSnapshot).toMatchObject({ source: 'user', providerModel: 'personal-model' });

    const stopped = backup.nodes.find((node) => node.title === 'Stopped Branch')!;
    expect(stopped).toMatchObject({
      status: 'stopped',
      answer: 'Partial stopped answer',
      errorMessage: 'Generation stopped by user'
    });
    expect(backup.nodes.find((node) => node.title === 'Generating Node')!.status).toBe('generating');
    expect(backup.settings).toEqual({
      defaultModel: { id: backup.personalModels[0].id, source: 'user' },
      lastModel: { id: backup.nodes.find((node) => node.title === 'Merge AB')!.modelSnapshot.modelId, source: 'admin_granted' }
    });
    expect(Object.keys(backup.personalModels[0]).sort()).toEqual([
      'baseUrl',
      'contextWindow',
      'createdAt',
      'enabled',
      'id',
      'inputPricePer1M',
      'maxOutput',
      'name',
      'outputPricePer1M',
      'providerModel',
      'updatedAt',
      'version'
    ]);

    for (const secret of [
      'sk-system-secret',
      'sk-shared-secret',
      'sk-personal-secret',
      'password-12345',
      'password_hash',
      'token_hash',
      'csrf_token',
      'encrypted_api_key',
      'api_key_iv',
      'api_key_tag',
      'model_grants'
    ]) {
      expect(result.content).not.toContain(secret);
    }
    expect(result.content).not.toMatch(
      /"(?:apiKey|encryptedApiKey|apiKeyIv|apiKeyTag|keyMask|hasKey|passwordHash|tokenHash|csrfToken|sessionToken|grants|sessions|emailTokens)"\s*:/
    );
  });

  it('restores valid backups with remapped ids, preserved structure, and cleared personal model keys', async () => {
    const fixture = await createFixture();
    const { db, userA, userB, catalog, modelConfig, backupService, sharedModel, personalModel } = fixture;
    const exported = backupService.exportBackup(userA.id);
    const backup = parseBackup(exported.content);
    const originalThreadIds = new Set(backup.threads.map((thread) => thread.id));
    const originalNodeIds = new Set(backup.nodes.map((node) => node.id));

    const systemBefore = db
      .prepare('SELECT * FROM model_configs WHERE id = ?')
      .get(fixture.systemModel.modelId);
    const sharedBefore = db
      .prepare('SELECT * FROM model_configs WHERE id = ?')
      .get(sharedModel.modelId);
    const grantsBefore = db
      .prepare('SELECT model_id, user_id, granted_by, created_at FROM model_grants ORDER BY model_id, user_id')
      .all();
    const userBSnapshot = snapshotAccount(db, userB.id);

    db.prepare("UPDATE threads SET title = 'Stale title' WHERE id = ?").run(fixture.threadOneId);
    db.prepare(
      `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
       VALUES (?, ?, 'Stale extra thread', 1, 1, ?, ?)`
    ).run(newId(), userA.id, FIXED_NOW, FIXED_NOW);
    db.prepare("UPDATE model_configs SET name = 'Stale model name' WHERE id = ?").run(personalModel.modelId);
    db.prepare(
      `UPDATE user_settings
       SET default_model_id = NULL, default_model_source = NULL, last_model_id = NULL, last_model_source = NULL
       WHERE user_id = ?`
    ).run(userA.id);

    const preview = backupService.previewImport(userA.id, backup);
    expect(preview).toMatchObject({
      version: 1,
      exportedAt: FIXED_NOW,
      threadCount: 2,
      nodeCount: 8,
      mergeNodeCount: 1,
      sourceLinkCount: 2,
      personalModelCount: 1,
      interruptedGeneratingNodeCount: 1
    });
    expect(preview.warnings).toEqual(
      expect.arrayContaining([
        '个人模型配置已恢复，密钥需重新填写后才能使用。',
        '备份中包含 1 个生成中节点，导入后将标记为已中断并可原地重试。'
      ])
    );

    const hookObservedTitles: string[] = [];
    const imported = await backupService.importBackup(
      userA.id,
      { backup, currentPassword: 'password-12345', confirmReplace: true },
      {
        beforeReplace: (userId) => {
          expect(userId).toBe(userA.id);
          const row = db.prepare('SELECT title FROM threads WHERE id = ?').get(fixture.threadOneId) as {
            title: string;
          };
          hookObservedTitles.push(row.title);
        }
      }
    );

    expect(hookObservedTitles).toEqual(['Stale title']);
    expect(imported).toMatchObject({
      version: 1,
      exportedAt: FIXED_NOW,
      importedAt: FIXED_NOW,
      threadCount: 2,
      nodeCount: 8,
      mergeNodeCount: 1,
      sourceLinkCount: 2,
      personalModelCount: 1,
      interruptedGeneratingNodeCount: 1
    });

    const importedThreads = db
      .prepare('SELECT * FROM threads WHERE user_id = ? ORDER BY created_at, id')
      .all(userA.id) as Array<{ id: string; title: string; title_is_default: number; version: number }>;
    expect(importedThreads.map((thread) => thread.title)).toEqual(['Backup Thread', 'Generating Thread']);
    expect(importedThreads[0]).toMatchObject({ title_is_default: 0, version: 4 });
    expect(importedThreads[1]).toMatchObject({ title_is_default: 1, version: 2 });
    expect(importedThreads.some((thread) => originalThreadIds.has(thread.id))).toBe(false);

    const importedNodes = db
      .prepare('SELECT * FROM nodes WHERE user_id = ? ORDER BY created_at, id')
      .all(userA.id) as Array<Record<string, any>>;
    expect(importedNodes).toHaveLength(8);
    expect(importedNodes.some((node) => originalNodeIds.has(node.id))).toBe(false);
    const byTitle = new Map(importedNodes.map((node) => [node.title as string, node]));
    const importedRoot = byTitle.get('Root')!;
    const importedBranchA = byTitle.get('Branch A')!;
    const importedMerge = byTitle.get('Merge AB')!;
    const importedChild = byTitle.get('Merge Child')!;
    const importedStopped = byTitle.get('Stopped Branch')!;
    const importedGenerating = byTitle.get('Generating Node')!;

    expect(importedBranchA.parent_id).toBe(importedRoot.id);
    expect(importedChild.parent_id).toBe(importedMerge.id);
    expect(importedChild).toMatchObject({
      prompt_tokens: 123,
      completion_tokens: 45,
      tokens_estimated: 0,
      cost_estimate: 0.123
    });
    expect(importedStopped).toMatchObject({
      status: 'stopped',
      answer: 'Partial stopped answer',
      error_message: 'Generation stopped by user',
      version: 3
    });
    expect(importedGenerating).toMatchObject({
      status: 'interrupted',
      answer: 'Partial streamed answer',
      completed_at: null
    });
    expect(importedGenerating.error_message).toContain('重试');

    const importedSources = db
      .prepare(
        `SELECT n.title, ns.position
         FROM node_sources ns
         JOIN nodes n ON n.id = ns.source_node_id
         WHERE ns.node_id = ?
         ORDER BY ns.position`
      )
      .all(importedMerge.id) as Array<{ title: string; position: number }>;
    expect(importedSources).toEqual([
      { title: 'Branch B', position: 0 },
      { title: 'Branch A', position: 1 }
    ]);

    const importedPersonalModel = db
      .prepare("SELECT * FROM model_configs WHERE source = 'user' AND owner_user_id = ?")
      .get(userA.id) as Record<string, any>;
    expect(importedPersonalModel.id).not.toBe(personalModel.modelId);
    expect(importedPersonalModel).toMatchObject({
      name: 'Personal Model',
      base_url: 'http://127.0.0.1:11434/v1',
      provider_model: 'personal-model',
      context_window: 16000,
      max_output: 2048,
      input_price_per_1m: 1.5,
      output_price_per_1m: 6,
      enabled: 1,
      has_key: 0,
      encrypted_api_key: null,
      api_key_iv: null,
      api_key_tag: null,
      key_mask: null
    });
    expect(JSON.parse(importedChild.model_snapshot)).toMatchObject({
      modelId: importedPersonalModel.id,
      source: 'user',
      providerModel: 'personal-model'
    });
    expect(JSON.parse(importedMerge.model_snapshot)).toMatchObject({
      modelId: sharedModel.modelId,
      source: 'admin_granted'
    });

    expect(imported.settings).toEqual({
      defaultModel: { id: importedPersonalModel.id, source: 'user' },
      lastModel: { id: sharedModel.modelId, source: 'admin_granted' }
    });
    expect(modelConfig.getSettings(userA.id)).toEqual(imported.settings);
    expect(catalog.listAvailableModels(userA.id).map((model) => model.modelId)).toEqual([
      fixture.systemModel.modelId,
      sharedModel.modelId
    ]);

    expect(db.prepare('SELECT * FROM model_configs WHERE id = ?').get(fixture.systemModel.modelId)).toEqual(
      systemBefore
    );
    expect(db.prepare('SELECT * FROM model_configs WHERE id = ?').get(sharedModel.modelId)).toEqual(
      sharedBefore
    );
    expect(
      db
        .prepare('SELECT model_id, user_id, granted_by, created_at FROM model_grants ORDER BY model_id, user_id')
        .all()
    ).toEqual(grantsBefore);
    expect(snapshotAccount(db, userB.id)).toEqual(userBSnapshot);
    expect(imported.settings).not.toBeNull();
    expect(JSON.stringify(imported)).not.toContain('sk-personal-secret');
    expect(JSON.stringify(imported)).not.toContain('password-12345');
  });

  it('preserves multiple root nodes through export, preview, and import', async () => {
    const fixture = await createFixture();
    insertNode(fixture.db, {
      userId: fixture.userA.id,
      threadId: fixture.threadOneId,
      title: 'Additional Root',
      question: 'Additional root question',
      answer: 'Additional root answer',
      modelSnapshot: {
        modelId: fixture.systemModel.modelId,
        source: fixture.systemModel.source,
        name: fixture.systemModel.name,
        providerModel: fixture.systemModel.providerModel,
        contextWindow: fixture.systemModel.contextWindow,
        maxOutput: fixture.systemModel.maxOutput,
        inputPricePer1M: fixture.systemModel.inputPricePer1M,
        outputPricePer1M: fixture.systemModel.outputPricePer1M
      },
      createdAt: '2026-12-15T01:07:00.000Z'
    });

    const backup = parseBackup(fixture.backupService.exportBackup(fixture.userA.id).content);
    const exportedRoots = backup.nodes.filter(
      (node) =>
        node.threadId === fixture.threadOneId &&
        node.parentId === null &&
        node.kind === 'message'
    );
    expect(exportedRoots.map((node) => node.title)).toEqual(
      expect.arrayContaining(['Root', 'Additional Root'])
    );

    const preview = fixture.backupService.previewImport(fixture.userA.id, backup);
    expect(preview.nodeCount).toBe(9);

    await fixture.backupService.importBackup(fixture.userA.id, {
      backup,
      currentPassword: 'password-12345',
      confirmReplace: true
    });

    const importedThread = fixture.db
      .prepare("SELECT id FROM threads WHERE user_id = ? AND title = 'Backup Thread'")
      .get(fixture.userA.id) as { id: string };
    const importedRoots = fixture.db
      .prepare(
        "SELECT title, parent_id FROM nodes WHERE thread_id = ? AND parent_id IS NULL AND kind = 'message' ORDER BY title"
      )
      .all(importedThread.id) as Array<{ title: string; parent_id: string | null }>;
    expect(importedRoots).toEqual([
      { title: 'Additional Root', parent_id: null },
      { title: 'Root', parent_id: null }
    ]);
  });

  it('rejects invalid backups before touching existing data or stopping active work', async () => {
    const { db, userA, backupService } = await createFixture();
    const backup = parseBackup(backupService.exportBackup(userA.id).content);
    const cases: Array<{
      name: string;
      code: string;
      issue?: string;
      mutate: (candidate: AccountBackupV1) => void;
    }> = [
      {
        name: 'unsupported version',
        code: 'UNSUPPORTED_BACKUP_VERSION',
        mutate: (candidate) => {
          (candidate as { version: number }).version = 2;
        }
      },
      {
        name: 'missing parent reference',
        code: 'INVALID_BACKUP',
        issue: '不存在的父节点',
        mutate: (candidate) => {
          candidate.nodes.find((node) => node.title === 'Merge Child')!.parentId = newId();
        }
      },
      {
        name: 'cross-thread merge source',
        code: 'INVALID_BACKUP',
        issue: '不属于同一会话',
        mutate: (candidate) => {
          const merge = candidate.nodes.find((node) => node.title === 'Merge AB')!;
          merge.sources[0].sourceNodeId = candidate.nodes.find((node) => node.title === 'Second Root')!.id;
        }
      },
      {
        name: 'relationship cycle',
        code: 'INVALID_BACKUP',
        issue: '关系存在环',
        mutate: (candidate) => {
          const root = candidate.nodes.find((node) => node.title === 'Root')!;
          const branch = candidate.nodes.find((node) => node.title === 'Branch A')!;
          root.parentId = branch.id;
          branch.parentId = root.id;
        }
      },
      {
        name: 'non-contiguous source positions',
        code: 'INVALID_BACKUP',
        issue: '来源顺序编号不连续',
        mutate: (candidate) => {
          candidate.nodes.find((node) => node.title === 'Merge AB')!.sources[1].position = 4;
        }
      },
      {
        name: 'duplicate node ids',
        code: 'INVALID_BACKUP',
        issue: '重复的节点',
        mutate: (candidate) => {
          candidate.nodes.push({ ...candidate.nodes[0], title: 'Duplicate Node', sources: [] });
        }
      }
    ];

    for (const testCase of cases) {
      const candidate = structuredClone(backup);
      testCase.mutate(candidate);
      const before = snapshotAccount(db, userA.id);
      let hookCalled = false;

      let previewError: unknown;
      try {
        backupService.previewImport(userA.id, candidate);
      } catch (error) {
        previewError = error;
      }
      expect(previewError, testCase.name).toMatchObject({ code: testCase.code });
      if (testCase.issue) {
        const details = (previewError as { details?: { issues?: string[] } }).details;
        expect(details?.issues?.join('\n'), testCase.name).toContain(testCase.issue);
      }

      await expect(
        backupService.importBackup(
          userA.id,
          { backup: candidate, currentPassword: 'password-12345', confirmReplace: true },
          {
            beforeReplace: () => {
              hookCalled = true;
            }
          }
        ),
        testCase.name
      ).rejects.toMatchObject({ code: testCase.code });
      expect(hookCalled, testCase.name).toBe(false);
      expect(snapshotAccount(db, userA.id), testCase.name).toEqual(before);
    }
  });

  it('ignores injected secrets, warns about cleared settings, and never persists sensitive fields', async () => {
    const { db, userA, backupService } = await createFixture();
    const candidate = structuredClone(
      parseBackup(backupService.exportBackup(userA.id).content)
    ) as AccountBackupV1 & Record<string, unknown>;
    (candidate.personalModels[0] as unknown as Record<string, unknown>).apiKey = 'sk-injected-secret';
    candidate.sessionToken = 'session-injected-secret';
    candidate.auth = { passwordHash: 'hash-injected-secret' };
    candidate.settings = {
      defaultModel: { id: newId(), source: 'system' },
      lastModel: { id: newId(), source: 'user' }
    };

    const preview = backupService.previewImport(userA.id, candidate);
    expect(preview.settings).toEqual({ defaultModel: null, lastModel: null });
    expect(preview.warnings).toEqual(
      expect.arrayContaining([
        '备份文件包含模型密钥字段，已忽略且不会覆盖当前密钥。',
        '备份文件包含登录凭据字段，已忽略。',
        '默认模型引用的模型当前不可用，已清除该设置。',
        '上次使用模型引用的个人模型不存在，已清除该设置。',
        '个人模型配置已恢复，密钥需重新填写后才能使用。'
      ])
    );

    const imported = await backupService.importBackup(userA.id, {
      backup: candidate,
      currentPassword: 'password-12345',
      confirmReplace: true
    });
    expect(imported.settings).toEqual({ defaultModel: null, lastModel: null });
    expect(db.prepare('SELECT * FROM user_settings WHERE user_id = ?').get(userA.id)).toMatchObject({
      default_model_id: null,
      default_model_source: null,
      last_model_id: null,
      last_model_source: null
    });
    const importedModel = db
      .prepare("SELECT * FROM model_configs WHERE source = 'user' AND owner_user_id = ?")
      .get(userA.id) as Record<string, unknown>;
    expect(importedModel).toMatchObject({
      has_key: 0,
      encrypted_api_key: null,
      api_key_iv: null,
      api_key_tag: null,
      key_mask: null
    });

    const persisted = JSON.stringify({
      threads: db.prepare('SELECT * FROM threads WHERE user_id = ?').all(userA.id),
      nodes: db.prepare('SELECT * FROM nodes WHERE user_id = ?').all(userA.id),
      models: db.prepare('SELECT * FROM model_configs WHERE owner_user_id = ?').all(userA.id),
      settings: db.prepare('SELECT * FROM user_settings WHERE user_id = ?').all(userA.id)
    });
    expect(persisted).not.toContain('sk-injected-secret');
    expect(persisted).not.toContain('session-injected-secret');
    expect(persisted).not.toContain('hash-injected-secret');
  });

  it('requires explicit confirmation and reauthentication, and rolls back failed replacements', async () => {
    const { db, userA, backupService } = await createFixture();
    const backup = parseBackup(backupService.exportBackup(userA.id).content);
    const before = snapshotAccount(db, userA.id);
    let hookCalls = 0;

    await expect(
      backupService.importBackup(
        userA.id,
        { backup, currentPassword: 'password-12345', confirmReplace: false as unknown as true },
        {
          beforeReplace: () => {
            hookCalls += 1;
          }
        }
      )
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    await expect(
      backupService.importBackup(
        userA.id,
        { backup, currentPassword: 'wrong-password', confirmReplace: true },
        {
          beforeReplace: () => {
            hookCalls += 1;
          }
        }
      )
    ).rejects.toMatchObject({ code: 'REAUTH_FAILED' });
    expect(hookCalls).toBe(0);
    expect(snapshotAccount(db, userA.id)).toEqual(before);

    const failingBackup = structuredClone(backup);
    failingBackup.threads.find((thread) => thread.title === 'Generating Thread')!.title = 'Rejected Thread';
    db.exec(`
      CREATE TRIGGER reject_backup_thread
      BEFORE INSERT ON threads
      WHEN NEW.title = 'Rejected Thread'
      BEGIN
        SELECT RAISE(ABORT, 'forced backup failure');
      END;
    `);

    await expect(
      backupService.importBackup(
        userA.id,
        { backup: failingBackup, currentPassword: 'password-12345', confirmReplace: true },
        {
          beforeReplace: () => {
            hookCalls += 1;
          }
        }
      )
    ).rejects.toThrow(/forced backup failure/);
    expect(hookCalls).toBe(1);
    expect(snapshotAccount(db, userA.id)).toEqual(before);
  });

  it('imports another account backup into the current account without changing or linking the source account', async () => {
    const { db, userA, userB, backupService } = await createFixture();
    const backup = parseBackup(backupService.exportBackup(userA.id).content);
    const userABefore = snapshotAccount(db, userA.id);
    const sourceThreadIds = new Set(userABefore.threads.map((thread) => (thread as { id: string }).id));
    const sourceNodeIds = new Set(userABefore.nodes.map((node) => (node as { id: string }).id));
    const sourceModelIds = new Set(userABefore.models.map((model) => (model as { id: string }).id));

    const imported = await backupService.importBackup(userB.id, {
      backup,
      currentPassword: 'password-12345',
      confirmReplace: true
    });

    expect(snapshotAccount(db, userA.id)).toEqual(userABefore);
    const userBThreads = db
      .prepare('SELECT * FROM threads WHERE user_id = ? ORDER BY created_at, id')
      .all(userB.id) as Array<{ id: string; title: string }>;
    const userBNodes = db.prepare('SELECT * FROM nodes WHERE user_id = ?').all(userB.id) as Array<{ id: string }>;
    const userBModels = db
      .prepare("SELECT * FROM model_configs WHERE source = 'user' AND owner_user_id = ?")
      .all(userB.id) as Array<{ id: string; has_key: number; owner_user_id: string }>;

    expect(userBThreads.map((thread) => thread.title)).toEqual(['Backup Thread', 'Generating Thread']);
    expect(userBNodes).toHaveLength(8);
    expect(userBModels).toHaveLength(1);
    expect(userBThreads.some((thread) => sourceThreadIds.has(thread.id))).toBe(false);
    expect(userBNodes.some((node) => sourceNodeIds.has(node.id))).toBe(false);
    expect(userBModels.some((model) => sourceModelIds.has(model.id))).toBe(false);
    expect(userBModels[0]).toMatchObject({ has_key: 0, owner_user_id: userB.id });
    expect(imported.settings?.defaultModel?.id).toBe(userBModels[0].id);
    expect(
      db
        .prepare('SELECT COUNT(*) AS count FROM node_sources ns JOIN nodes n ON n.id = ns.node_id WHERE n.user_id = ?')
        .get(userB.id)
    ).toEqual({ count: 2 });
  });
});
