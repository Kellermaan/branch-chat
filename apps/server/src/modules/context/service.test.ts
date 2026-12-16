import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { newId } from '../infra/crypto.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { ContextService } from './service.js';

async function createFixture() {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    ALLOW_PRIVATE_MODEL_URLS: 'true'
  });
  const auth = new AuthService(db, config, emailSender);
  const admin = await auth.bootstrapAdmin('admin@example.com', 'admin-password-123');
  const registration = await auth.register({ email: 'user@example.com', password: 'password-12345' });
  const user = await auth.verifyEmail(registration.verificationToken!);
  const catalog = new ModelCatalogService(db, config, auth);
  const model = await catalog.createAdminModel(admin.id, {
    name: 'Context Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'context-model',
    contextWindow: 32000,
    maxOutput: 4096,
    apiKey: 'sk-context-secret',
    currentPassword: 'admin-password-123',
    source: 'system'
  });
  const threads = new ThreadService(db);
  const thread = threads.createThread(user.id, { title: 'Context Graph' });
  const context = new ContextService(db, catalog);
  const modelRef = { id: model.modelId, source: 'system' as const };

  const snapshot = JSON.stringify({
    modelId: model.modelId,
    source: 'system',
    name: model.name,
    providerModel: model.providerModel,
    contextWindow: model.contextWindow,
    maxOutput: model.maxOutput,
    inputPricePer1M: null,
    outputPricePer1M: null
  });

  const insertNode = (input: {
    id?: string;
    parentId?: string | null;
    kind?: 'message' | 'merge';
    title: string;
    question: string;
    answer: string;
    sources?: string[];
    createdAt: string;
  }) => {
    const id = input.id ?? newId();
    db.prepare(
      `INSERT INTO nodes
       (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
        prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
        created_at, updated_at, started_at, completed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', ?, 10, 5, 0, 0.001, NULL, 1, ?, ?, ?, ?)`
    ).run(
      id,
      thread.id,
      user.id,
      input.parentId ?? null,
      input.kind ?? 'message',
      input.title,
      input.question,
      input.answer,
      snapshot,
      input.createdAt,
      input.createdAt,
      input.createdAt,
      input.createdAt
    );
    input.sources?.forEach((sourceId, position) => {
      db.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)').run(
        id,
        sourceId,
        position
      );
    });
    return id;
  };

  const root = insertNode({
    title: 'Root',
    question: 'Root question',
    answer: 'Root answer',
    createdAt: '2026-12-16T00:00:01.000Z'
  });
  const branchA = insertNode({
    parentId: root,
    title: 'Branch A',
    question: 'A question',
    answer: 'A answer',
    createdAt: '2026-12-16T00:00:02.000Z'
  });
  const branchA1 = insertNode({
    parentId: branchA,
    title: 'Branch A1',
    question: 'A1 question',
    answer: 'A1 answer',
    createdAt: '2026-12-16T00:00:03.000Z'
  });
  const branchA2 = insertNode({
    parentId: branchA,
    title: 'Branch A2',
    question: 'A2 question',
    answer: 'A2 answer',
    createdAt: '2026-12-16T00:00:04.000Z'
  });
  const branchB = insertNode({
    parentId: root,
    title: 'Branch B',
    question: 'B question',
    answer: 'B answer',
    createdAt: '2026-12-16T00:00:05.000Z'
  });
  const merge = insertNode({
    kind: 'merge',
    title: 'Merge AB',
    question: 'Merge A1 and B',
    answer: 'Merged answer',
    sources: [branchA1, branchB],
    createdAt: '2026-12-16T00:00:06.000Z'
  });
  const childOfMerge = insertNode({
    parentId: merge,
    title: 'Child of merge',
    question: 'Continue merged',
    answer: 'Continued answer',
    createdAt: '2026-12-16T00:00:07.000Z'
  });

  return {
    db,
    user,
    thread,
    context,
    catalog,
    admin,
    modelRef,
    nodes: { root, branchA, branchA1, branchA2, branchB, merge, childOfMerge }
  };
}

describe('ContextService', () => {
  it('keeps normal branch context on the ancestor chain and lists excluded siblings', async () => {
    const { context, user, thread, modelRef, nodes } = await createFixture();
    const preview = context.preview({
      userId: user.id,
      threadId: thread.id,
      parentId: nodes.branchA1,
      question: 'Follow up on A1',
      model: modelRef
    });

    expect(preview.mode).toBe('message');
    expect(preview.numberedNodes.map((node) => node.nodeId)).toEqual([
      nodes.root,
      nodes.branchA,
      nodes.branchA1
    ]);
    expect(preview.promptText).toContain('Root answer');
    expect(preview.promptText).toContain('A1 answer');
    expect(preview.promptText).not.toContain('B answer');
    expect(preview.promptText).not.toContain('A2 answer');
    expect(preview.excludedSiblings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ nodeId: nodes.branchA2, descendantCount: 1 }),
        expect.objectContaining({ nodeId: nodes.branchB, descendantCount: 1 })
      ])
    );
  });

  it('deduplicates common context, preserves source order, and detects duplicate merges', async () => {
    const { context, user, thread, modelRef, nodes } = await createFixture();
    const preview = context.preview({
      userId: user.id,
      threadId: thread.id,
      sourceNodeIds: [nodes.branchA1, nodes.branchB],
      question: 'Merge A1 and B',
      model: modelRef
    });

    expect(preview.mode).toBe('merge');
    expect(preview.commonNodeIds).toEqual([nodes.root]);
    expect(preview.numberedNodes.map((node) => node.nodeId)).toEqual([
      nodes.root,
      nodes.branchA,
      nodes.branchA1,
      nodes.branchB
    ]);
    expect(preview.sourceGroups.map((group) => group.sourceNodeId)).toEqual([nodes.branchA1, nodes.branchB]);
    expect(preview.promptText.match(/Root answer/g)).toHaveLength(1);
    expect(preview.duplicateMerge).toEqual({
      existingNodeId: nodes.merge,
      existingNodeTitle: 'Merge AB'
    });

    const similar = context.preview({
      userId: user.id,
      threadId: thread.id,
      sourceNodeIds: [nodes.branchA1, nodes.branchB],
      question: 'Different merge question',
      model: modelRef
    });
    expect(similar.duplicateMerge).toBeNull();
    expect(similar.similarMerge).toEqual({
      existingNodeId: nodes.merge,
      existingNodeTitle: 'Merge AB'
    });

    const reversed = context.preview({
      userId: user.id,
      threadId: thread.id,
      sourceNodeIds: [nodes.branchB, nodes.branchA1],
      question: 'Reverse order',
      model: modelRef
    });
    expect(reversed.numberedNodes.map((node) => node.nodeId)).toEqual([
      nodes.root,
      nodes.branchB,
      nodes.branchA,
      nodes.branchA1
    ]);
    expect(reversed.duplicateMerge).toBeNull();
    expect(reversed.similarMerge).toBeNull();
  });

  it('retains nested merge groups and reports ancestor-descendant inclusions', async () => {
    const { context, user, thread, modelRef, nodes } = await createFixture();
    const preview = context.preview({
      userId: user.id,
      threadId: thread.id,
      sourceNodeIds: [nodes.childOfMerge, nodes.branchA2],
      question: 'Outer merge',
      model: modelRef
    });

    expect(preview.commonNodeIds).toEqual([nodes.root, nodes.branchA]);
    const nestedEntry = preview.sourceGroups[0].entries.find(
      (entry) => entry.kind === 'merge' && entry.nodeId === nodes.merge
    );
    expect(nestedEntry?.kind).toBe('merge');
    if (nestedEntry?.kind === 'merge') {
      expect(nestedEntry.sources.map((source) => source.sourceNodeId)).toEqual([
        nodes.branchA1,
        nodes.branchB
      ]);
    }
    expect(preview.promptText).toContain('来源 1');
    expect(preview.promptText).toContain('来源 2');

    const inclusion = context.preview({
      userId: user.id,
      threadId: thread.id,
      sourceNodeIds: [nodes.branchA1, nodes.childOfMerge],
      question: 'Including a descendant',
      model: modelRef
    });
    expect(inclusion.inclusionWarnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceNodeId: nodes.branchA1,
          relatedNodeId: nodes.childOfMerge,
          relation: 'ancestor'
        }),
        expect.objectContaining({
          sourceNodeId: nodes.childOfMerge,
          relatedNodeId: nodes.branchA1,
          relation: 'descendant'
        })
      ])
    );
  });

  it('returns full context for existing nodes and computes warning and blocked budgets', async () => {
    const { context, catalog, admin, user, thread, modelRef, nodes } = await createFixture();
    const existing = context.previewNode(user.id, thread.id, nodes.childOfMerge);
    expect(existing.mode).toBe('node');
    expect(existing.numberedNodes.map((node) => node.nodeId)).toEqual([
      nodes.root,
      nodes.branchA,
      nodes.branchA1,
      nodes.branchB,
      nodes.merge,
      nodes.childOfMerge
    ]);
    expect(existing.promptText).toContain('Merged answer');

    const smallModel = await catalog.createAdminModel(admin.id, {
      name: 'Small Model',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'small-model',
      contextWindow: 1000,
      maxOutput: 1,
      apiKey: 'sk-small-secret',
      currentPassword: 'admin-password-123',
      source: 'system'
    });
    const smallRef = { id: smallModel.modelId, source: 'system' as const };
    const warning = context.preview({
      userId: user.id,
      threadId: thread.id,
      parentId: nodes.branchA1,
      question: 'a'.repeat(2400),
      model: smallRef
    });
    expect(warning.budgetStatus).toBe('warning');

    const blocked = context.preview({
      userId: user.id,
      threadId: thread.id,
      parentId: nodes.branchA1,
      question: 'a'.repeat(5000),
      model: smallRef
    });
    expect(blocked.budgetStatus).toBe('blocked');
    expect(blocked.budgetRatio).toBeGreaterThan(1);
    expect(blocked.budgetMessage).toContain('上下文超过可用输入预算');
    expect(modelRef.source).toBe('system');
  });

  it('rejects incomplete, duplicate, or cross-account sources', async () => {
    const { db, context, user, thread, modelRef, nodes } = await createFixture();
    db.prepare("UPDATE nodes SET status = 'failed' WHERE id = ?").run(nodes.branchB);
    expect(() =>
      context.preview({
        userId: user.id,
        threadId: thread.id,
        sourceNodeIds: [nodes.branchA1, nodes.branchB],
        question: 'Bad source',
        model: modelRef
      })
    ).toThrow('只有已完成节点可以作为合并来源');

    db.prepare("UPDATE nodes SET status = 'completed' WHERE id = ?").run(nodes.branchB);
    expect(() =>
      context.preview({
        userId: user.id,
        threadId: thread.id,
        sourceNodeIds: [nodes.branchA1, nodes.branchA1],
        question: 'Duplicate source',
        model: modelRef
      })
    ).toThrow('合并来源不能重复');

    expect(() =>
      context.preview({
        userId: '00000000-0000-4000-8000-000000000000',
        threadId: thread.id,
        parentId: nodes.branchA1,
        question: 'Wrong account',
        model: modelRef
      })
    ).toThrow('会话不存在');
  });
});
