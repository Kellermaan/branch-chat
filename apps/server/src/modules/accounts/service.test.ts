import { describe, expect, it } from 'vitest';
import type { ModelSnapshot } from '@branch-chat/shared';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { newId } from '../infra/crypto.js';
import { MemoryEmailSender } from '../infra/email.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { ModelConfigService } from '../model-config/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { AccountService } from './service.js';

const FIXED_NOW = '2026-12-16T08:30:00.000Z';

const fakeModelClient: ModelClient = {
  async complete() {
    throw new Error('Model completion is not used in account tests.');
  },
  async testConnection() {
    return undefined;
  }
};

async function registerVerified(auth: AuthService, email: string) {
  const registration = await auth.register({ email, password: 'password-12345' });
  return auth.verifyEmail(registration.verificationToken!);
}

function insertThread(
  db: ReturnType<typeof createInMemoryDatabase>,
  input: { userId: string; title: string; createdAt: string }
): string {
  const id = newId();
  db.prepare(
    `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
     VALUES (?, ?, ?, 0, 1, ?, ?)`
  ).run(id, input.userId, input.title, input.createdAt, input.createdAt);
  return id;
}

function insertNode(
  db: ReturnType<typeof createInMemoryDatabase>,
  input: {
    userId: string;
    threadId: string;
    parentId?: string | null;
    kind?: 'message' | 'merge';
    title: string;
    question: string;
    answer: string;
    status?: 'generating' | 'completed';
    modelSnapshot: ModelSnapshot;
    promptTokens?: number | null;
    completionTokens?: number | null;
    costEstimate?: number | null;
    createdAt: string;
    sources?: Array<{ sourceNodeId: string; position: number }>;
  }
): string {
  const id = newId();
  const status = input.status ?? 'completed';
  db.prepare(
    `INSERT INTO nodes
     (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
      prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
      created_at, updated_at, started_at, completed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, 1, ?, ?, ?, ?)`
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
    input.costEstimate ?? null,
    input.createdAt,
    input.createdAt,
    status === 'generating' ? input.createdAt : null,
    status === 'completed' ? input.createdAt : null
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

function insertJob(
  db: ReturnType<typeof createInMemoryDatabase>,
  input: {
    userId: string;
    threadId: string;
    nodeId: string;
    status: 'queued' | 'running' | 'completed';
    modelSnapshot: ModelSnapshot;
    createdAt: string;
  }
): string {
  const id = newId();
  db.prepare(
    `INSERT INTO generation_jobs
     (id, node_id, thread_id, user_id, status, model_snapshot, partial_answer, error_message,
      cancel_requested_at, created_at, started_at, finished_at)
     VALUES (?, ?, ?, ?, ?, ?, '', NULL, NULL, ?, ?, ?)`
  ).run(
    id,
    input.nodeId,
    input.threadId,
    input.userId,
    input.status,
    JSON.stringify(input.modelSnapshot),
    input.createdAt,
    input.status === 'queued' ? null : input.createdAt,
    input.status === 'completed' ? input.createdAt : null
  );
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
    jobs: db.prepare('SELECT * FROM generation_jobs WHERE user_id = ? ORDER BY id').all(userId),
    models: db
      .prepare("SELECT * FROM model_configs WHERE source = 'user' AND owner_user_id = ? ORDER BY id")
      .all(userId),
    settings: db.prepare('SELECT * FROM user_settings WHERE user_id = ?').all(userId),
    grants: db.prepare('SELECT * FROM model_grants WHERE user_id = ? ORDER BY model_id').all(userId),
    emailTokens: db
      .prepare('SELECT * FROM email_tokens WHERE user_id = ? ORDER BY id')
      .all(userId)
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
  const service = new AccountService(db, auth);

  const systemModel = await catalog.createAdminModel(admin.id, {
    name: 'System Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'system-model',
    contextWindow: 64000,
    maxOutput: 4096,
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
  const personalModelA = await modelConfig.createUserModel(userA.id, {
    name: 'Personal A',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'personal-a',
    contextWindow: 16000,
    maxOutput: 2048,
    apiKey: 'sk-personal-a',
    currentPassword: 'password-12345'
  });
  const personalModelB = await modelConfig.createUserModel(userB.id, {
    name: 'Personal B',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'personal-b',
    contextWindow: 16000,
    maxOutput: 2048,
    apiKey: 'sk-personal-b',
    currentPassword: 'password-12345'
  });

  const systemSnapshot: ModelSnapshot = {
    modelId: systemModel.modelId,
    source: 'system',
    name: systemModel.name,
    providerModel: systemModel.providerModel,
    contextWindow: systemModel.contextWindow,
    maxOutput: systemModel.maxOutput,
    inputPricePer1M: null,
    outputPricePer1M: null
  };
  const sharedSnapshot: ModelSnapshot = {
    modelId: sharedModel.modelId,
    source: 'admin_granted',
    name: sharedModel.name,
    providerModel: sharedModel.providerModel,
    contextWindow: sharedModel.contextWindow,
    maxOutput: sharedModel.maxOutput,
    inputPricePer1M: null,
    outputPricePer1M: null
  };

  const threadOne = insertThread(db, {
    userId: userA.id,
    title: 'Account Thread',
    createdAt: '2026-12-15T01:00:00.000Z'
  });
  insertThread(db, {
    userId: userA.id,
    title: 'Empty Thread',
    createdAt: '2026-12-15T02:00:00.000Z'
  });
  const otherThread = insertThread(db, {
    userId: userB.id,
    title: 'Other Thread',
    createdAt: '2026-12-15T03:00:00.000Z'
  });

  const root = insertNode(db, {
    userId: userA.id,
    threadId: threadOne,
    title: 'Root',
    question: 'Root question',
    answer: 'Root answer',
    modelSnapshot: systemSnapshot,
    promptTokens: 10,
    completionTokens: 5,
    costEstimate: 0.01,
    createdAt: '2026-12-15T01:01:00.000Z'
  });
  const branchA = insertNode(db, {
    userId: userA.id,
    threadId: threadOne,
    parentId: root,
    title: 'Branch A',
    question: 'A question',
    answer: 'A answer',
    modelSnapshot: systemSnapshot,
    promptTokens: 20,
    completionTokens: 10,
    createdAt: '2026-12-15T01:02:00.000Z'
  });
  const branchB = insertNode(db, {
    userId: userA.id,
    threadId: threadOne,
    parentId: root,
    title: 'Branch B',
    question: 'B question',
    answer: 'B answer',
    modelSnapshot: systemSnapshot,
    promptTokens: 15,
    completionTokens: 5,
    createdAt: '2026-12-15T01:03:00.000Z'
  });
  const merge = insertNode(db, {
    userId: userA.id,
    threadId: threadOne,
    kind: 'merge',
    title: 'Merge AB',
    question: 'Merge question',
    answer: 'Merge answer',
    modelSnapshot: sharedSnapshot,
    promptTokens: 30,
    completionTokens: 15,
    costEstimate: 0.02,
    createdAt: '2026-12-15T01:04:00.000Z',
    sources: [
      { sourceNodeId: branchA, position: 0 },
      { sourceNodeId: branchB, position: 1 }
    ]
  });
  const generatingNode = insertNode(db, {
    userId: userA.id,
    threadId: threadOne,
    parentId: merge,
    title: 'Generating Node',
    question: 'Generating question',
    answer: 'Partial answer',
    status: 'generating',
    modelSnapshot: sharedSnapshot,
    createdAt: '2026-12-15T01:05:00.000Z'
  });
  insertNode(db, {
    userId: userB.id,
    threadId: otherThread,
    title: 'Other Node',
    question: 'Other question',
    answer: 'Other answer',
    modelSnapshot: systemSnapshot,
    promptTokens: 7,
    completionTokens: 3,
    costEstimate: 0.005,
    createdAt: '2026-12-15T03:01:00.000Z'
  });

  insertJob(db, {
    userId: userA.id,
    threadId: threadOne,
    nodeId: root,
    status: 'completed',
    modelSnapshot: systemSnapshot,
    createdAt: '2026-12-15T01:01:00.000Z'
  });
  insertJob(db, {
    userId: userA.id,
    threadId: threadOne,
    nodeId: generatingNode,
    status: 'running',
    modelSnapshot: sharedSnapshot,
    createdAt: '2026-12-15T01:05:00.000Z'
  });

  modelConfig.setDefaultModel(userA.id, { id: personalModelA.modelId, source: 'user' });
  modelConfig.setLastModel(userA.id, { id: sharedModel.modelId, source: 'admin_granted' });

  return {
    db,
    auth,
    admin,
    userA,
    userB,
    catalog,
    modelConfig,
    service,
    systemModel,
    sharedModel,
    personalModelA,
    personalModelB
  };
}

describe('AccountService', () => {
  it('reports account data overview with token and cost totals isolated by account', async () => {
    const { service, userA, userB } = await createFixture();

    const overviewA = service.getOverview(userA.id);
    expect(overviewA).toMatchObject({
      threadCount: 2,
      nodeCount: 5,
      mergeNodeCount: 1,
      activeGenerationCount: 1,
      personalModelCount: 1,
      totalTokens: 110
    });
    expect(overviewA.estimatedCost).toBeCloseTo(0.03);

    const overviewB = service.getOverview(userB.id);
    expect(overviewB).toMatchObject({
      threadCount: 1,
      nodeCount: 1,
      mergeNodeCount: 0,
      activeGenerationCount: 0,
      personalModelCount: 1,
      totalTokens: 10
    });
    expect(overviewB.estimatedCost).toBeCloseTo(0.005);
  });

  it('clears only conversation data after confirmation and password reauthentication', async () => {
    const fixture = await createFixture();
    const { db, service, userA, userB, systemModel, sharedModel, personalModelA } = fixture;
    const before = snapshotAccount(db, userA.id);
    const userBBefore = snapshotAccount(db, userB.id);
    const grantsBefore = db
      .prepare('SELECT * FROM model_grants ORDER BY model_id, user_id')
      .all();
    const systemBefore = db.prepare('SELECT * FROM model_configs WHERE id = ?').get(systemModel.modelId);
    const sharedBefore = db.prepare('SELECT * FROM model_configs WHERE id = ?').get(sharedModel.modelId);
    const hookCalls: Array<{ userId: string; threadCount: number }> = [];

    await expect(
      service.clearConversationData(userA.id, {
        currentPassword: 'password-12345',
        confirmText: 'wrong text' as '清空全部会话数据'
      })
    ).rejects.toMatchObject({ code: 'CONFIRMATION_REQUIRED' });
    await expect(
      service.clearConversationData(userA.id, {
        currentPassword: 'wrong-password',
        confirmText: '清空全部会话数据'
      })
    ).rejects.toMatchObject({ code: 'REAUTH_FAILED' });
    expect(snapshotAccount(db, userA.id)).toEqual(before);

    db.exec(`
      CREATE TRIGGER reject_clear
      BEFORE DELETE ON threads
      WHEN OLD.title = 'Empty Thread'
      BEGIN
        SELECT RAISE(ABORT, 'forced clear failure');
      END;
    `);
    await expect(
      service.clearConversationData(
        userA.id,
        { currentPassword: 'password-12345', confirmText: '清空全部会话数据' },
        {
          beforeClear: (userId) => {
            hookCalls.push({ userId, threadCount: service.getOverview(userId).threadCount });
          }
        }
      )
    ).rejects.toThrow(/forced clear failure/);
    expect(hookCalls).toHaveLength(1);
    expect(snapshotAccount(db, userA.id)).toEqual(before);
    db.exec('DROP TRIGGER reject_clear;');

    const result = await service.clearConversationData(
      userA.id,
      { currentPassword: 'password-12345', confirmText: '清空全部会话数据' },
      {
        beforeClear: (userId) => {
          hookCalls.push({ userId, threadCount: service.getOverview(userId).threadCount });
        }
      }
    );

    expect(result).toEqual({
      deletedThreadCount: 2,
      deletedNodeCount: 5,
      deletedSourceCount: 2
    });
    expect(hookCalls).toEqual([
      { userId: userA.id, threadCount: 2 },
      { userId: userA.id, threadCount: 2 }
    ]);
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM threads WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare(
          `SELECT COUNT(*) AS count
           FROM node_sources ns
           JOIN nodes n ON n.id = ns.node_id
           WHERE n.user_id = ?`
        )
        .get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM generation_jobs WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });

    expect(
      db
        .prepare("SELECT * FROM model_configs WHERE source = 'user' AND owner_user_id = ?")
        .get(userA.id)
    ).toEqual((before.models as Array<Record<string, unknown>>)[0]);
    expect(
      db
        .prepare(
          `SELECT default_model_id, default_model_source, last_model_id, last_model_source
           FROM user_settings WHERE user_id = ?`
        )
        .get(userA.id)
    ).toEqual({
      default_model_id: personalModelA.modelId,
      default_model_source: 'user',
      last_model_id: sharedModel.modelId,
      last_model_source: 'admin_granted'
    });
    expect(
      db.prepare('SELECT * FROM model_grants ORDER BY model_id, user_id').all()
    ).toEqual(grantsBefore);
    expect(db.prepare('SELECT * FROM model_configs WHERE id = ?').get(systemModel.modelId)).toEqual(
      systemBefore
    );
    expect(db.prepare('SELECT * FROM model_configs WHERE id = ?').get(sharedModel.modelId)).toEqual(
      sharedBefore
    );
    expect(snapshotAccount(db, userB.id)).toEqual(userBBefore);
    expect(service.getOverview(userA.id)).toMatchObject({
      threadCount: 0,
      nodeCount: 0,
      mergeNodeCount: 0,
      activeGenerationCount: 0,
      personalModelCount: 1,
      totalTokens: 0,
      estimatedCost: 0
    });
  });

  it('rejects account deletion for invalid confirmation, wrong password, or administrator accounts', async () => {
    const { service, auth, admin, userA } = await createFixture();
    let hookCalls = 0;
    const hook = {
      beforeDelete: () => {
        hookCalls += 1;
      }
    };

    await expect(
      service.deleteAccount(
        admin.id,
        { currentPassword: 'admin-password-123', confirmEmail: 'admin@example.com' },
        hook
      )
    ).rejects.toMatchObject({ code: 'ADMIN_NOT_ALLOWED' });
    await expect(
      service.deleteAccount(
        userA.id,
        { currentPassword: 'wrong-password', confirmEmail: 'usera@example.com' },
        hook
      )
    ).rejects.toMatchObject({ code: 'REAUTH_FAILED' });
    await expect(
      service.deleteAccount(
        userA.id,
        { currentPassword: 'password-12345', confirmEmail: 'other@example.com' },
        hook
      )
    ).rejects.toMatchObject({ code: 'CONFIRMATION_MISMATCH' });

    expect(hookCalls).toBe(0);
    expect(auth.findUserById(userA.id)).toBeDefined();
    expect(auth.findUserById(admin.id)).toBeDefined();
  });

  it('deletes the account, its data, grants, sessions, and personal models without affecting others', async () => {
    const fixture = await createFixture();
    const { db, auth, admin, userA, userB, service, systemModel, sharedModel } = fixture;
    const sessionA = await auth.login({ email: 'usera@example.com', password: 'password-12345' });
    const sessionB = await auth.login({ email: 'userb@example.com', password: 'password-12345' });
    const userBBefore = snapshotAccount(db, userB.id);
    const systemBefore = db.prepare('SELECT * FROM model_configs WHERE id = ?').get(systemModel.modelId);
    const sharedBefore = db.prepare('SELECT * FROM model_configs WHERE id = ?').get(sharedModel.modelId);
    const hookStates: Array<{ userId: string; exists: boolean }> = [];

    const result = await service.deleteAccount(
      userA.id,
      { currentPassword: 'password-12345', confirmEmail: 'usera@example.com' },
      {
        beforeDelete: (userId) => {
          hookStates.push({ userId, exists: auth.findUserById(userId) !== undefined });
        }
      }
    );

    expect(result).toEqual({
      deletedThreadCount: 2,
      deletedNodeCount: 5,
      deletedPersonalModelCount: 1,
      deletedGrantCount: 1
    });
    expect(hookStates).toEqual([{ userId: userA.id, exists: true }]);
    expect(auth.findUserById(userA.id)).toBeUndefined();
    expect(auth.getSession(sessionA.token)).toBeNull();
    await expect(
      auth.login({ email: 'usera@example.com', password: 'password-12345' })
    ).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(auth.getSession(sessionB.token)).not.toBeNull();

    expect(
      db.prepare('SELECT COUNT(*) AS count FROM threads WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM generation_jobs WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db
        .prepare("SELECT COUNT(*) AS count FROM model_configs WHERE source = 'user' AND owner_user_id = ?")
        .get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM model_grants WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM sessions WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM email_tokens WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM user_settings WHERE user_id = ?').get(userA.id)
    ).toEqual({ count: 0 });

    expect(snapshotAccount(db, userB.id)).toEqual(userBBefore);
    expect(db.prepare('SELECT * FROM model_configs WHERE id = ?').get(systemModel.modelId)).toEqual(
      systemBefore
    );
    expect(db.prepare('SELECT * FROM model_configs WHERE id = ?').get(sharedModel.modelId)).toEqual(
      sharedBefore
    );
    expect(
      db.prepare('SELECT COUNT(*) AS count FROM model_grants WHERE user_id = ?').get(userB.id)
    ).toEqual({ count: 1 });
    expect(auth.findUserById(admin.id)).toBeDefined();
    expect(auth.findUserById(userB.id)).toBeDefined();
  });
});
