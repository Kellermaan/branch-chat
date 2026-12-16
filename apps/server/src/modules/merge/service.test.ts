import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { ConversationService } from '../conversation/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { GenerationJobManager } from '../jobs/service.js';
import type { ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { MergeService } from './service.js';

const modelClient: ModelClient = {
  async complete(request) {
    request.onToken?.('Merged answer');
    return { content: 'Merged answer', promptTokens: 80, completionTokens: 12 };
  },
  async testConnection() {
    return undefined;
  }
};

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
  const register = async (email: string) => {
    const result = await auth.register({ email, password: 'password-12345' });
    return auth.verifyEmail(result.verificationToken!);
  };
  const userA = await register('usera@example.com');
  const userB = await register('userb@example.com');
  const catalog = new ModelCatalogService(db, config, auth);
  const model = await catalog.createAdminModel(admin.id, {
    name: 'Merge Model',
    baseUrl: 'http://127.0.0.1:11434/v1',
    providerModel: 'merge-model',
    contextWindow: 32000,
    maxOutput: 4096,
    apiKey: 'sk-merge-secret',
    currentPassword: 'admin-password-123',
    source: 'system'
  });
  const threads = new ThreadService(db);
  const thread = threads.createThread(userA.id);
  const context = new ContextService(db, catalog);
  const jobs = new GenerationJobManager(db, modelClient, {
    hooks: {
      onThreadUpdated(threadId) {
        threads.touchThread(threadId);
      },
      onRootCompleted(threadId, question) {
        threads.renameDefaultTitleIfNeeded(threadId, question);
      }
    }
  });
  const conversation = new ConversationService(db, catalog, context, jobs);
  const merge = new MergeService(catalog, context, conversation);
  const modelRef = { id: model.modelId, source: 'system' as const };
  return { admin, userA, userB, thread, catalog, context, jobs, conversation, merge, modelRef };
}

describe('MergeService', () => {
  it('creates ordered merge nodes without modifying source branches', async () => {
    const { userA, thread, jobs, conversation, merge, modelRef } = await createFixture();
    const root = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root',
      model: modelRef
    });
    await jobs.waitForJob(root.job.id);
    const left = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Left branch',
      model: modelRef
    });
    await jobs.waitForJob(left.job.id);
    const right = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Right branch',
      model: modelRef
    });
    await jobs.waitForJob(right.job.id);
    const leftBefore = conversation.getNodeView(userA.id, thread.id, left.node.id);
    const rightBefore = conversation.getNodeView(userA.id, thread.id, right.node.id);

    const created = merge.createMerge(userA.id, thread.id, {
      sourceNodeIds: [right.node.id, left.node.id],
      question: 'Compare branches',
      model: modelRef
    });
    await jobs.waitForJob(created.job.id);
    const completed = conversation.getNodeView(userA.id, thread.id, created.node.id);

    expect(completed).toMatchObject({
      kind: 'merge',
      parentId: null,
      status: 'completed',
      answer: 'Merged answer'
    });
    expect(completed.sources.map((source) => source.nodeId)).toEqual([right.node.id, left.node.id]);
    expect(conversation.getNodeView(userA.id, thread.id, left.node.id)).toEqual(leftBefore);
    expect(conversation.getNodeView(userA.id, thread.id, right.node.id)).toEqual(rightBefore);
  });

  it('requires explicit allowDuplicate for identical merges and allows different order', async () => {
    const { userA, thread, jobs, conversation, merge, modelRef } = await createFixture();
    const root = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root',
      model: modelRef
    });
    await jobs.waitForJob(root.job.id);
    const left = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Left',
      model: modelRef
    });
    await jobs.waitForJob(left.job.id);
    const right = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Right',
      model: modelRef
    });
    await jobs.waitForJob(right.job.id);

    const first = merge.createMerge(userA.id, thread.id, {
      sourceNodeIds: [left.node.id, right.node.id],
      question: 'Same question',
      model: modelRef
    });
    await jobs.waitForJob(first.job.id);
    expect(() =>
      merge.createMerge(userA.id, thread.id, {
        sourceNodeIds: [left.node.id, right.node.id],
        question: '  Same question  ',
        model: modelRef
      })
    ).toThrow('已存在相同来源顺序和问题的合并节点');

    const duplicate = merge.createMerge(userA.id, thread.id, {
      sourceNodeIds: [left.node.id, right.node.id],
      question: 'Same question',
      model: modelRef,
      allowDuplicate: true
    });
    await jobs.waitForJob(duplicate.job.id);
    expect(duplicate.node.id).not.toBe(first.node.id);

    const reordered = merge.createMerge(userA.id, thread.id, {
      sourceNodeIds: [right.node.id, left.node.id],
      question: 'Same question',
      model: modelRef
    });
    await jobs.waitForJob(reordered.job.id);
    expect(reordered.node.sources.map((source) => source.nodeId)).toEqual([right.node.id, left.node.id]);
  });

  it('allows ancestor and descendant sources and preserves nested merges for later merges', async () => {
    const { userA, thread, context, jobs, conversation, merge, modelRef } = await createFixture();
    const root = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root',
      model: modelRef
    });
    await jobs.waitForJob(root.job.id);
    const child = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Child',
      model: modelRef
    });
    await jobs.waitForJob(child.job.id);
    const sibling = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Sibling',
      model: modelRef
    });
    await jobs.waitForJob(sibling.job.id);

    const inclusive = merge.createMerge(userA.id, thread.id, {
      sourceNodeIds: [root.node.id, child.node.id],
      question: 'Include both',
      model: modelRef
    });
    await jobs.waitForJob(inclusive.job.id);
    expect(inclusive.node.sources).toHaveLength(2);

    const nested = merge.createMerge(userA.id, thread.id, {
      sourceNodeIds: [inclusive.node.id, sibling.node.id],
      question: 'Nested merge',
      model: modelRef
    });
    await jobs.waitForJob(nested.job.id);
    const preview = context.previewNode(userA.id, thread.id, nested.node.id);
    const nestedEntry = preview.entries.find(
      (entry) => entry.kind === 'merge' && entry.nodeId === nested.node.id
    );
    expect(nestedEntry?.kind).toBe('merge');
    if (nestedEntry?.kind === 'merge') {
      expect(nestedEntry.sources[0].entries.some((entry) => entry.kind === 'merge')).toBe(true);
    }
  });

  it('rejects cross-account merges and blocked budgets', async () => {
    const { userA, userB, thread, catalog, admin, jobs, conversation, merge, modelRef } = await createFixture();
    const root = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root',
      model: modelRef
    });
    await jobs.waitForJob(root.job.id);
    const child = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Child',
      model: modelRef
    });
    await jobs.waitForJob(child.job.id);
    expect(() =>
      merge.createMerge(userB.id, thread.id, {
        sourceNodeIds: [root.node.id, child.node.id],
        question: 'Cross account',
        model: modelRef
      })
    ).toThrow('会话不存在');

    const tiny = await catalog.createAdminModel(admin.id, {
      name: 'Tiny Merge',
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: 'tiny-merge',
      contextWindow: 1000,
      maxOutput: 1,
      apiKey: 'sk-tiny-merge',
      currentPassword: 'admin-password-123',
      source: 'system'
    });
    expect(() =>
      merge.createMerge(userA.id, thread.id, {
        sourceNodeIds: [root.node.id, child.node.id],
        question: 'a'.repeat(5000),
        model: { id: tiny.modelId, source: 'system' }
      })
    ).toThrow('上下文超过可用输入预算');
  });
});
