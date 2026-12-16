import { describe, expect, it } from 'vitest';
import type { ModelClient } from '../model-catalog/client.js';
import { loadConfig } from './config.js';
import { MemoryEmailSender } from './email.js';
import { createRuntime, initializeRuntime } from './runtime.js';

function testConfig(extra: Record<string, string> = {}) {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_PATH: ':memory:',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true',
    ALLOW_PRIVATE_MODEL_URLS: 'true',
    SESSION_COOKIE_SECURE: 'false',
    ...extra
  });
}

describe('runtime composition', () => {
  it('bootstraps the administrator, recovers interrupted jobs, and wires completion hooks', async () => {
    const emailSender = new MemoryEmailSender();
    const modelClient: ModelClient = {
      async complete() {
        return { content: 'Completed answer', promptTokens: 8, completionTokens: 2 };
      },
      async testConnection() {
        return undefined;
      }
    };
    const runtime = createRuntime({
      config: testConfig({
        ADMIN_EMAIL: 'admin@example.com',
        ADMIN_PASSWORD: 'admin-password-123'
      }),
      emailSender,
      modelClient
    });

    try {
      const initialized = await initializeRuntime(runtime);
      expect(initialized).toEqual({ adminBootstrapped: true, recoveredJobs: 0 });
      const admin = runtime.services.auth.findUserByEmail('admin@example.com');
      expect(admin?.role).toBe('admin');

      const model = await runtime.services.modelCatalog.createAdminModel(admin!.id, {
        name: 'System Model',
        baseUrl: 'http://127.0.0.1:11434/v1',
        providerModel: 'system-model',
        contextWindow: 32000,
        maxOutput: 4096,
        apiKey: 'sk-system-secret',
        currentPassword: 'admin-password-123',
        source: 'system'
      });
      const registration = await runtime.services.auth.register({
        email: 'user@example.com',
        password: 'password-12345'
      });
      const user = await runtime.services.auth.verifyEmail(registration.verificationToken!);
      const thread = runtime.services.threads.createThread(user.id, {});
      const result = runtime.services.conversation.createMessageNode(user.id, thread.id, {
        parentId: null,
        question: 'A long first question that should become the thread title',
        model: { id: model.modelId, source: 'system' }
      });
      await runtime.services.jobs.waitForJob(result.job.id);
      expect(runtime.services.threads.listThreads(user.id)[0]?.title).toBe(
        'A long first question that should become the thread title'
      );

      const now = new Date().toISOString();
      const interruptedThread = runtime.services.threads.createThread(user.id, {
        title: 'Interrupted thread'
      });
      const nodeId = '00000000-0000-4000-8000-000000000001';
      const jobId = '00000000-0000-4000-8000-000000000002';
      runtime.db
        .prepare(
          `INSERT INTO nodes
           (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
            prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
            created_at, updated_at, started_at, completed_at)
           VALUES (?, ?, ?, NULL, 'message', 'Interrupted', 'Question', 'partial', 'generating', ?, NULL, NULL, 1, NULL, NULL, 1, ?, ?, ?, NULL)`
        )
        .run(
          nodeId,
          interruptedThread.id,
          user.id,
          JSON.stringify(result.node.modelSnapshot),
          now,
          now,
          now
        );
      runtime.db
        .prepare(
          `INSERT INTO generation_jobs
           (id, node_id, thread_id, user_id, status, model_snapshot, partial_answer, error_message,
            cancel_requested_at, created_at, started_at, finished_at)
           VALUES (?, ?, ?, ?, 'running', ?, 'partial', NULL, NULL, ?, ?, NULL)`
        )
        .run(
          jobId,
          nodeId,
          interruptedThread.id,
          user.id,
          JSON.stringify(result.node.modelSnapshot),
          now,
          now
        );

      const recovered = await initializeRuntime(runtime);
      expect(recovered.recoveredJobs).toBe(1);
      const interrupted = runtime.db.prepare('SELECT status, answer FROM nodes WHERE id = ?').get(nodeId) as {
        status: string;
        answer: string;
      };
      expect(interrupted).toEqual({ status: 'interrupted', answer: 'partial' });

    } finally {
      runtime.close();
    }
  });
});
