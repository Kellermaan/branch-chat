import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { ContextService } from '../context/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { AppError } from '../infra/errors.js';
import type { ChatMessage, ChatCompletionRequest, ModelClient } from '../model-catalog/client.js';
import { ModelCatalogService } from '../model-catalog/service.js';
import { GenerationJobManager } from '../jobs/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { ConversationService } from './service.js';

class FakeModelClient implements ModelClient {
  mode: 'complete' | 'block' | 'fail' = 'complete';
  prompts: ChatMessage[][] = [];
  private startWaiters: Array<() => void> = [];

  async complete(request: ChatCompletionRequest) {
    this.prompts.push(request.messages);
    for (const resolve of this.startWaiters.splice(0)) {
      resolve();
    }
    if (this.mode === 'fail') {
      request.onToken?.('Partial ');
      throw new AppError(400, 'MODEL_REQUEST_FAILED', '模型调用失败，请稍后重试。');
    }
    if (this.mode === 'block') {
      request.onToken?.('Partial ');
      return new Promise<never>((_resolve, reject) => {
        request.signal?.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      });
    }
    request.onToken?.('Answer ');
    request.onToken?.('complete');
    return { content: 'Answer complete', promptTokens: 100, completionTokens: 20 };
  }

  async testConnection() {
    return undefined;
  }

  waitForStart(): Promise<void> {
    return new Promise((resolve) => {
      this.startWaiters.push(resolve);
    });
  }
}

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
  const createModel = (name: string, contextWindow: number, maxOutput: number) =>
    catalog.createAdminModel(admin.id, {
      name,
      baseUrl: 'http://127.0.0.1:11434/v1',
      providerModel: name.toLowerCase().replace(/\s+/g, '-'),
      contextWindow,
      maxOutput,
      apiKey: `sk-${name}`,
      currentPassword: 'admin-password-123',
      source: 'system'
    });
  const model1 = await createModel('Model One', 32000, 4096);
  const model2 = await createModel('Model Two', 64000, 8192);
  const tinyModel = await createModel('Tiny Model', 1000, 1);
  const threads = new ThreadService(db);
  const thread = threads.createThread(userA.id);
  const context = new ContextService(db, catalog);
  const fakeClient = new FakeModelClient();
  const jobs = new GenerationJobManager(db, fakeClient, {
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
  const ref1 = { id: model1.modelId, source: 'system' as const };
  const ref2 = { id: model2.modelId, source: 'system' as const };
  const tinyRef = { id: tinyModel.modelId, source: 'system' as const };
  return { db, userA, userB, catalog, threads, thread, context, fakeClient, jobs, conversation, ref1, ref2, tinyRef };
}

describe('ConversationService', () => {
  it('creates a root node, streams completion, records model usage, and renames the default thread title', async () => {
    const { db, userA, thread, fakeClient, jobs, conversation, ref1 } = await createFixture();
    const created = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'What is the RDMA memory registration lifecycle?',
      model: ref1
    });
    expect(created.node).toMatchObject({
      kind: 'message',
      parentId: null,
      status: 'generating',
      answer: '',
      modelSnapshot: expect.objectContaining({ source: 'system', name: 'Model One' })
    });
    expect(created.node.title).toBe('What is the RDMA memory…');
    const completedJob = await jobs.waitForJob(created.job.id);
    expect(completedJob.status).toBe('completed');

    const node = conversation.getNodeView(userA.id, thread.id, created.node.id);
    expect(node).toMatchObject({
      status: 'completed',
      answer: 'Answer complete',
      promptTokens: 100,
      completionTokens: 20,
      tokensEstimated: false
    });
    const threadRow = db.prepare('SELECT title, title_is_default FROM threads WHERE id = ?').get(thread.id) as {
      title: string;
      title_is_default: number;
    };
    expect(threadRow.title_is_default).toBe(0);
    expect(threadRow.title).toBe('What is the RDMA memory registration lifecycle?');
    expect(fakeClient.prompts[0][0].content).toContain('Branch Chat');
    expect(fakeClient.prompts[0][1].content).toContain('What is the RDMA memory registration lifecycle?');
  });

  it('isolates sibling branches and records a different model snapshot for each node', async () => {
    const { userA, thread, fakeClient, jobs, conversation, ref1, ref2 } = await createFixture();
    const root = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root question',
      model: ref1
    });
    await jobs.waitForJob(root.job.id);
    const branchA = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Branch A question',
      model: ref1
    });
    await jobs.waitForJob(branchA.job.id);
    const branchB = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Branch B question',
      model: ref2
    });
    await jobs.waitForJob(branchB.job.id);

    expect(branchA.node.modelSnapshot.name).toBe('Model One');
    expect(branchB.node.modelSnapshot.name).toBe('Model Two');
    const branchBPrompt = fakeClient.prompts[2][1].content;
    expect(branchBPrompt).toContain('Root question');
    expect(branchBPrompt).toContain('Branch B question');
    expect(branchBPrompt).not.toContain('Branch A question');
  });

  it('creates multiple root nodes with independent contexts and deletion', async () => {
    const { db, userA, thread, fakeClient, jobs, conversation, ref1, ref2 } = await createFixture();
    const rootA = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root A',
      model: ref1
    });
    await jobs.waitForJob(rootA.job.id);
    const childA = conversation.createMessageNode(userA.id, thread.id, {
      parentId: rootA.node.id,
      question: 'Child A',
      model: ref1
    });
    await jobs.waitForJob(childA.job.id);
    const rootB = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root B',
      model: ref2
    });
    await jobs.waitForJob(rootB.job.id);
    const childB = conversation.createMessageNode(userA.id, thread.id, {
      parentId: rootB.node.id,
      question: 'Child B',
      model: ref2
    });
    await jobs.waitForJob(childB.job.id);

    expect(rootA.node.parentId).toBeNull();
    expect(rootB.node.parentId).toBeNull();
    expect(fakeClient.prompts[0][1].content).toContain('Root A');
    expect(fakeClient.prompts[0][1].content).not.toContain('Root B');
    expect(fakeClient.prompts[2][1].content).toContain('Root B');
    expect(fakeClient.prompts[2][1].content).not.toContain('Root A');
    expect(fakeClient.prompts[3][1].content).toContain('Root B');
    expect(fakeClient.prompts[3][1].content).toContain('Child B');
    expect(fakeClient.prompts[3][1].content).not.toContain('Root A');

    const threadRow = db.prepare('SELECT title FROM threads WHERE id = ?').get(thread.id) as { title: string };
    expect(threadRow.title).toBe('Root A');

    const rootAView = conversation.getNodeView(userA.id, thread.id, rootA.node.id);
    const deleted = conversation.deleteNode(userA.id, thread.id, rootA.node.id, {
      version: rootAView.version,
      confirmSubtree: true
    });
    expect(deleted.deletedNodeCount).toBe(2);
    expect(conversation.getNodeView(userA.id, thread.id, rootB.node.id).parentId).toBeNull();
    expect(conversation.getNodeView(userA.id, thread.id, childB.node.id).parentId).toBe(rootB.node.id);
  });

  it('blocks a second concurrent generation, stops partial output, and retries in the same node', async () => {
    const { userA, thread, fakeClient, jobs, conversation, ref1 } = await createFixture();
    fakeClient.mode = 'block';
    const created = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Start a long task',
      model: ref1
    });
    await fakeClient.waitForStart();
    expect(() =>
      conversation.createMessageNode(userA.id, thread.id, {
        parentId: created.node.id,
        question: 'Concurrent question',
        model: ref1
      })
    ).toThrow('当前会话正在生成');

    const stopped = conversation.stopNode(userA.id, thread.id, created.node.id);
    expect(stopped.node).toMatchObject({ status: 'stopped', answer: 'Partial ' });
    await jobs.waitForJob(created.job.id);
    const stoppedView = conversation.getNodeView(userA.id, thread.id, created.node.id);
    expect(stoppedView.status).toBe('stopped');
    expect(() =>
      conversation.createMessageNode(userA.id, thread.id, {
        parentId: stoppedView.id,
        question: 'Cannot continue stopped node',
        model: ref1
      })
    ).toThrow('只有已完成节点可以作为继续提问的父节点');

    fakeClient.mode = 'complete';
    const retried = conversation.retryNode(userA.id, thread.id, created.node.id, {
      model: ref1,
      version: stoppedView.version
    });
    expect(retried.node.status).toBe('generating');
    expect(retried.node.id).toBe(created.node.id);
    await jobs.waitForJob(retried.job.id);
    const completed = conversation.getNodeView(userA.id, thread.id, created.node.id);
    expect(completed).toMatchObject({ status: 'completed', answer: 'Answer complete' });
    expect(conversation.getDeletePreview(userA.id, thread.id, created.node.id).nodeCount).toBe(1);
  });

  it('rejects blocked budgets and enforces node rename versions without changing content', async () => {
    const { userA, thread, jobs, conversation, ref1, tinyRef } = await createFixture();
    expect(() =>
      conversation.createMessageNode(userA.id, thread.id, {
        parentId: null,
        question: 'a'.repeat(5000),
        model: tinyRef
      })
    ).toThrow('上下文超过可用输入预算');

    const created = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Original question',
      model: ref1
    });
    await jobs.waitForJob(created.job.id);
    const before = conversation.getNodeView(userA.id, thread.id, created.node.id);
    const renamed = conversation.renameNode(userA.id, thread.id, created.node.id, {
      title: 'Renamed node',
      version: before.version
    });
    expect(renamed.title).toBe('Renamed node');
    expect(renamed.question).toBe('Original question');
    expect(renamed.answer).toBe('Answer complete');
    expect(() =>
      conversation.renameNode(userA.id, thread.id, created.node.id, {
        title: 'Stale rename',
        version: before.version
      })
    ).toThrow('节点已在其他位置更新');
  });

  it('previews and deletes full subtrees with dependent merges, and isolates accounts', async () => {
    const { userA, userB, catalog, context, jobs, conversation, thread, ref1 } = await createFixture();
    const root = conversation.createMessageNode(userA.id, thread.id, {
      parentId: null,
      question: 'Root',
      model: ref1
    });
    await jobs.waitForJob(root.job.id);
    const child = conversation.createMessageNode(userA.id, thread.id, {
      parentId: root.node.id,
      question: 'Child',
      model: ref1
    });
    await jobs.waitForJob(child.job.id);

    const resolved = catalog.resolveModelForUser(userA.id, ref1);
    const mergePreview = context.preview({
      userId: userA.id,
      threadId: thread.id,
      sourceNodeIds: [root.node.id, child.node.id],
      question: 'Merge root and child',
      model: ref1
    });
    const merge = conversation.createGenerationNode({
      userId: userA.id,
      threadId: thread.id,
      kind: 'merge',
      parentId: null,
      sourceNodeIds: [root.node.id, child.node.id],
      question: 'Merge root and child',
      model: resolved,
      preview: mergePreview
    });
    await jobs.waitForJob(merge.job.id);
    const mergeChild = conversation.createMessageNode(userA.id, thread.id, {
      parentId: merge.node.id,
      question: 'After merge',
      model: ref1
    });
    await jobs.waitForJob(mergeChild.job.id);

    const preview = conversation.getDeletePreview(userA.id, thread.id, root.node.id);
    expect(preview.nodeCount).toBe(4);
    expect(preview.descendantCount).toBe(3);
    expect(preview.nodeIds).toEqual(expect.arrayContaining([root.node.id, child.node.id, merge.node.id, mergeChild.node.id]));
    const rootView = conversation.getNodeView(userA.id, thread.id, root.node.id);
    expect(() =>
      conversation.deleteNode(userA.id, thread.id, root.node.id, { version: rootView.version })
    ).toThrow('需要确认将一并删除全部后代');
    expect(() =>
      conversation.deleteNode(userB.id, thread.id, root.node.id, {
        version: rootView.version,
        confirmSubtree: true
      })
    ).toThrow('会话不存在');

    const deleted = conversation.deleteNode(userA.id, thread.id, root.node.id, {
      version: rootView.version,
      confirmSubtree: true
    });
    expect(deleted.deletedNodeCount).toBe(4);
    expect(() => conversation.getDeletePreview(userA.id, thread.id, root.node.id)).toThrow('节点不存在');
  });
});
