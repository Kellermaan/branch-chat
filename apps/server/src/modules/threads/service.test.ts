import { describe, expect, it } from 'vitest';
import { AuthService } from '../auth/service.js';
import { loadConfig } from '../infra/config.js';
import { MemoryEmailSender } from '../infra/email.js';
import { newId } from '../infra/crypto.js';
import { createInMemoryDatabase } from '../persistence/db.js';
import { ThreadService } from './service.js';

async function createFixture() {
  const db = createInMemoryDatabase();
  const emailSender = new MemoryEmailSender();
  const config = loadConfig({
    NODE_ENV: 'test',
    APP_ORIGIN: 'http://localhost:5173',
    ALLOW_DEV_EMAIL_PREVIEW: 'true'
  });
  const auth = new AuthService(db, config, emailSender);
  const register = async (email: string) => {
    const result = await auth.register({ email, password: 'password-12345' });
    return auth.verifyEmail(result.verificationToken!);
  };
  const userA = await register('usera@example.com');
  const userB = await register('userb@example.com');
  let tick = 0;
  const clock = { now: () => `2026-12-16T00:00:${String(tick++).padStart(2, '0')}.000Z` };
  const service = new ThreadService(db, clock);
  return { db, service, userA, userB };
}

describe('ThreadService', () => {
  it('creates, lists, renames, and isolates threads by account', async () => {
    const { service, userA, userB } = await createFixture();
    const first = service.createThread(userA.id);
    expect(first).toMatchObject({ title: '新会话', nodeCount: 0, version: 1, generatingNodeId: null });
    const second = service.createThread(userA.id, { title: 'Second Thread' });
    expect(service.listThreads(userA.id).map((thread) => thread.id)).toEqual([second.id, first.id]);
    expect(service.listThreads(userB.id)).toHaveLength(0);

    const renamed = service.renameThread(userA.id, first.id, { title: 'Renamed', version: first.version });
    expect(renamed).toMatchObject({ title: 'Renamed', version: 2 });
    expect(() => service.getThread(userB.id, first.id)).toThrow('会话不存在');
    expect(() => service.renameThread(userB.id, first.id, { title: 'Hijacked', version: 1 })).toThrow(
      '会话不存在'
    );
  });

  it('rejects stale thread updates without overwriting newer state', async () => {
    const { service, userA } = await createFixture();
    const thread = service.createThread(userA.id);
    const updated = service.renameThread(userA.id, thread.id, { title: 'New Title', version: thread.version });
    expect(() =>
      service.renameThread(userA.id, thread.id, { title: 'Stale Title', version: thread.version })
    ).toThrow('会话已在其他位置更新');
    expect(service.getThread(userA.id, thread.id).thread).toMatchObject({
      title: 'New Title',
      version: updated.version
    });
  });

  it('returns ordered node details with merge sources and deletes the full thread tree', async () => {
    const { db, service, userA } = await createFixture();
    const thread = service.createThread(userA.id, { title: 'Graph' });
    const rootId = newId();
    const mergeId = newId();
    const now = '2026-12-16T00:00:01.000Z';
    const snapshot = JSON.stringify({
      modelId: '00000000-0000-4000-8000-000000000001',
      source: 'system',
      name: 'System',
      providerModel: 'model',
      contextWindow: 32000,
      maxOutput: 4096,
      inputPricePer1M: null,
      outputPricePer1M: null
    });
    db.prepare(
      `INSERT INTO nodes
       (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
        prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
        created_at, updated_at, started_at, completed_at)
       VALUES (?, ?, ?, NULL, 'message', 'Root', 'Root question', 'Root answer', 'completed', ?,
               10, 5, 0, 0.001, NULL, 1, ?, ?, ?, ?)`
    ).run(rootId, thread.id, userA.id, snapshot, now, now, now, now);
    const childId = newId();
    db.prepare(
      `INSERT INTO nodes
       (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
        prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
        created_at, updated_at, started_at, completed_at)
       VALUES (?, ?, ?, ?, 'message', 'Child', 'Child question', 'Child answer', 'completed', ?,
               10, 5, 0, 0.001, NULL, 1, ?, ?, ?, ?)`
    ).run(childId, thread.id, userA.id, rootId, snapshot, now, now, now, now);
    db.prepare(
      `INSERT INTO nodes
       (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot,
        prompt_tokens, completion_tokens, tokens_estimated, cost_estimate, error_message, version,
        created_at, updated_at, started_at, completed_at)
       VALUES (?, ?, ?, NULL, 'merge', 'Merge', 'Merge question', 'Merge answer', 'completed', ?,
               10, 5, 0, 0.001, NULL, 1, ?, ?, ?, ?)`
    ).run(mergeId, thread.id, userA.id, snapshot, now, now, now, now);
    db.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, 0)').run(
      mergeId,
      rootId
    );
    db.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, 1)').run(
      mergeId,
      childId
    );

    const detail = service.getThread(userA.id, thread.id);
    expect(detail.thread.nodeCount).toBe(3);
    expect(detail.nodes.find((node) => node.id === mergeId)?.sources).toEqual([
      expect.objectContaining({ nodeId: rootId, position: 0 }),
      expect.objectContaining({ nodeId: childId, position: 1 })
    ]);

    expect(() =>
      service.deleteThread(userA.id, thread.id, { version: thread.version + 1, confirm: true })
    ).toThrow('会话已在其他位置更新');
    expect(service.deleteThread(userA.id, thread.id, { version: thread.version, confirm: true })).toEqual({
      deletedNodeCount: 3
    });
    expect(service.listThreads(userA.id)).toHaveLength(0);
    expect((db.prepare('SELECT COUNT(*) AS count FROM nodes').get() as { count: number }).count).toBe(0);
  });
});
