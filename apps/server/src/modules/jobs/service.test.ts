import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { AppError } from '../infra/errors.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { newId } from '../infra/crypto.js';
import type { ModelClient } from '../model-catalog/client.js';
import type { ResolvedModel } from '../model-catalog/service.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from '../threads/service.js';
import { GenerationJobManager, insertGenerationJob } from './service.js';

const resolvedModel: ResolvedModel = {
  id: '00000000-0000-4000-8000-000000000010',
  source: 'system',
  ownerUserId: null,
  name: 'Job Model',
  baseUrl: 'http://127.0.0.1:11434/v1',
  providerModel: 'job-model',
  contextWindow: 32000,
  maxOutput: 4096,
  inputPricePer1M: 2,
  outputPricePer1M: 10,
  apiKey: 'sk-job-secret',
  keyMask: '****cret',
  enabled: true,
  version: 1
};

function createFakeClient() {
  let mode: 'complete' | 'fail' | 'abortable' = 'complete';
  let tokenStarted: (() => void) | null = null;
  let tokenSignal = new Promise<void>((resolve) => {
    tokenStarted = resolve;
  });
  const client: ModelClient = {
    async complete(request) {
      request.onToken?.('Hello ');
      tokenStarted?.();
      if (mode === 'fail') {
        request.onToken?.('partial');
        throw new AppError(400, 'MODEL_REQUEST_FAILED', '模型服务返回 401：[redacted]');
      }
      if (mode === 'abortable') {
        await new Promise<never>((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        });
      }
      request.onToken?.('world');
      return { content: 'Hello world', promptTokens: 120, completionTokens: 30 };
    },
    async testConnection() {
      return undefined;
    }
  };
  return {
    client,
    setMode(next: 'complete' | 'fail' | 'abortable') {
      mode = next;
      tokenSignal = new Promise<void>((resolve) => {
        tokenStarted = resolve;
      });
    },
    waitForFirstToken() {
      return tokenSignal;
    }
  };
}

async function createFixture() {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true'
  });
  const auth = new AuthService(db, config, emailSender);
  const registration = await auth.register({ email: 'user@example.com', password: 'password-12345' });
  const user = await auth.verifyEmail(registration.verificationToken!);
  const threads = new ThreadService(db);
  const thread = threads.createThread(user.id, { title: 'Jobs' });
  const fake = createFakeClient();
  let threadUpdates = 0;
  const rootCompletions: Array<{ threadId: string; question: string }> = [];
  const manager = new GenerationJobManager(db, fake.client, {
    hooks: {
      onThreadUpdated() {
        threadUpdates += 1;
      },
      onRootCompleted(threadId, question) {
        rootCompletions.push({ threadId, question });
      }
    }
  });
  return { db, user, thread, fake, manager, getThreadUpdates: () => threadUpdates, rootCompletions };
}

function insertGeneratingNode(
  db: ReturnType<typeof createInMemoryDatabase>,
  input: { threadId: string; userId: string; question?: string; now?: string }
) {
  const nodeId = newId();
  const now = input.now ?? new Date().toISOString();
  db.prepare(
    `INSERT INTO nodes
     (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
      prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
      created_at, updated_at, started_at, completed_at)
     VALUES (?, ?, ?, NULL, 'message', ?, ?, '', 'generating', ?, NULL, NULL, 1, NULL, NULL, 1,
             ?, ?, ?, NULL)`
  ).run(
    nodeId,
    input.threadId,
    input.userId,
    'Root node',
    input.question ?? 'What is Branch Chat?',
    JSON.stringify({
      modelId: resolvedModel.id,
      source: resolvedModel.source,
      name: resolvedModel.name,
      providerModel: resolvedModel.providerModel,
      contextWindow: resolvedModel.contextWindow,
      maxOutput: resolvedModel.maxOutput,
      inputPricePer1M: resolvedModel.inputPricePer1M,
      outputPricePer1M: resolvedModel.outputPricePer1M
    }),
    now,
    now,
    now
  );
  const jobId = insertGenerationJob(db, {
    nodeId,
    threadId: input.threadId,
    userId: input.userId,
    modelSnapshot: {
      modelId: resolvedModel.id,
      source: resolvedModel.source,
      name: resolvedModel.name,
      providerModel: resolvedModel.providerModel,
      contextWindow: resolvedModel.contextWindow,
      maxOutput: resolvedModel.maxOutput,
      inputPricePer1M: resolvedModel.inputPricePer1M,
      outputPricePer1M: resolvedModel.outputPricePer1M
    },
    now
  });
  return { nodeId, jobId };
}

describe('GenerationJobManager', () => {
  it('streams partial content, persists completion usage, and notifies subscribers', async () => {
    const { db, user, thread, manager, getThreadUpdates, rootCompletions } = await createFixture();
    const { nodeId, jobId } = insertGeneratingNode(db, { threadId: thread.id, userId: user.id });
    const events: string[] = [];
    const unsubscribe = manager.subscribe(thread.id, (event) => {
      events.push(`${event.job.status}:${event.job.partialAnswer}`);
    });

    manager.enqueue({
      jobId,
      nodeId,
      threadId: thread.id,
      userId: user.id,
      promptText: 'What is Branch Chat?',
      model: resolvedModel,
      estimatedInputTokens: 100
    });
    const job = await manager.waitForJob(jobId);
    unsubscribe();

    expect(job).toMatchObject({ status: 'completed', partialAnswer: 'Hello world', errorMessage: null });
    const node = db.prepare('SELECT * FROM nodes WHERE id = ?').get(nodeId) as {
      status: string;
      answer: string;
      prompt_tokens: number;
      completion_tokens: number;
      tokens_estimated: number;
      cost_estimate: number;
    };
    expect(node).toMatchObject({
      status: 'completed',
      answer: 'Hello world',
      prompt_tokens: 120,
      completion_tokens: 30,
      tokens_estimated: 0
    });
    expect(node.cost_estimate).toBeCloseTo(0.00054, 8);
    expect(events.some((event) => event.includes('running:Hello '))).toBe(true);
    expect(events.some((event) => event.startsWith('completed:'))).toBe(true);
    expect(getThreadUpdates()).toBeGreaterThan(0);
    expect(rootCompletions).toEqual([{ threadId: thread.id, question: 'What is Branch Chat?' }]);
  });

  it('stops an active job, preserves partial content, and does not mark it completed', async () => {
    const { db, user, thread, fake, manager } = await createFixture();
    fake.setMode('abortable');
    const { nodeId, jobId } = insertGeneratingNode(db, { threadId: thread.id, userId: user.id });
    manager.enqueue({
      jobId,
      nodeId,
      threadId: thread.id,
      userId: user.id,
      promptText: 'Stop me',
      model: resolvedModel,
      estimatedInputTokens: 100
    });
    await fake.waitForFirstToken();
    const stopped = manager.stopByNode(user.id, thread.id, nodeId);
    await manager.waitForJob(jobId);

    expect(stopped.status).toBe('stopped');
    expect(stopped.partialAnswer).toBe('Hello ');
    const node = db.prepare('SELECT status, answer, completed_at FROM nodes WHERE id = ?').get(nodeId) as {
      status: string;
      answer: string;
      completed_at: string | null;
    };
    expect(node).toEqual({ status: 'stopped', answer: 'Hello ', completed_at: null });
  });

  it('persists partial content and a sanitized error when generation fails', async () => {
    const { db, user, thread, fake, manager } = await createFixture();
    fake.setMode('fail');
    const { nodeId, jobId } = insertGeneratingNode(db, { threadId: thread.id, userId: user.id });
    manager.enqueue({
      jobId,
      nodeId,
      threadId: thread.id,
      userId: user.id,
      promptText: 'Fail me',
      model: resolvedModel,
      estimatedInputTokens: 100
    });
    const job = await manager.waitForJob(jobId);
    expect(job).toMatchObject({
      status: 'failed',
      partialAnswer: 'Hello partial',
      errorMessage: '模型服务返回 401：[redacted]'
    });
    expect(JSON.stringify(job)).not.toContain('sk-job-secret');
    const node = db.prepare('SELECT status, answer, error_message FROM nodes WHERE id = ?').get(nodeId) as {
      status: string;
      answer: string;
      error_message: string;
    };
    expect(node).toEqual({
      status: 'failed',
      answer: 'Hello partial',
      error_message: '模型服务返回 401：[redacted]'
    });
  });

  it('marks leftover generating jobs as interrupted on startup recovery', async () => {
    const { db, user, thread, manager } = await createFixture();
    const { nodeId, jobId } = insertGeneratingNode(db, { threadId: thread.id, userId: user.id });
    db.prepare("UPDATE generation_jobs SET status = 'running', partial_answer = 'Saved partial' WHERE id = ?").run(
      jobId
    );
    expect(manager.recoverInterruptedJobs()).toBe(1);
    expect(manager.getJob(jobId)).toMatchObject({
      status: 'interrupted',
      partialAnswer: 'Saved partial',
      errorMessage: '服务异常导致生成中断，可原地重试。'
    });
    const node = db.prepare('SELECT status, answer FROM nodes WHERE id = ?').get(nodeId) as {
      status: string;
      answer: string;
    };
    expect(node).toEqual({ status: 'interrupted', answer: 'Saved partial' });
  });

  it('enforces account ownership and rejects stopping inactive nodes', async () => {
    const { db, user, thread, manager } = await createFixture();
    const { nodeId } = insertGeneratingNode(db, { threadId: thread.id, userId: user.id });
    expect(() =>
      manager.stopByNode('00000000-0000-4000-8000-000000000099', thread.id, nodeId)
    ).toThrow('节点不存在');
    db.prepare("UPDATE nodes SET status = 'completed' WHERE id = ?").run(nodeId);
    expect(() => manager.stopByNode(user.id, thread.id, nodeId)).toThrow('当前节点没有正在进行的生成任务');
  });
});
