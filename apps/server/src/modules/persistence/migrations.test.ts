import { afterEach, describe, expect, it } from 'vitest';
import { createInMemoryDatabase, type AppDatabase } from './db.js';

let db: AppDatabase | null = null;

function now(): string {
  return new Date().toISOString();
}

function seedUser(database: AppDatabase, id = 'user-1', role: 'user' | 'admin' = 'user'): void {
  const timestamp = now();
  database
    .prepare(
      'INSERT INTO users (id, email, password_hash, role, email_verified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(id, `${id}@example.com`, 'hash', role, timestamp, timestamp, timestamp);
}

function seedThread(database: AppDatabase, id = 'thread-1', userId = 'user-1'): void {
  const timestamp = now();
  database
    .prepare('INSERT INTO threads (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(id, userId, 'Test thread', timestamp, timestamp);
}

function seedNode(
  database: AppDatabase,
  input: {
    id: string;
    threadId?: string;
    userId?: string;
    parentId?: string | null;
    kind?: 'message' | 'merge';
    status?: string;
  }
): void {
  const timestamp = now();
  database
    .prepare(
      `INSERT INTO nodes
       (id, thread_id, user_id, parent_id, kind, title, question, answer, status, model_snapshot, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.id,
      input.threadId ?? 'thread-1',
      input.userId ?? 'user-1',
      input.parentId ?? null,
      input.kind ?? 'message',
      input.id,
      'Question',
      '',
      input.status ?? 'completed',
      '{"modelId":"model-1","source":"system","name":"Model","providerModel":"gpt","contextWindow":1000,"maxOutput":100}',
      timestamp,
      timestamp
    );
}

afterEach(() => {
  db?.close();
  db = null;
});

describe('persistence migrations', () => {
  it('applies the schema migrations idempotently', () => {
    db = createInMemoryDatabase();
    const firstCount = db.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number };
    expect(firstCount.count).toBe(2);

    db.close();
    db = createInMemoryDatabase();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => (row as { name: string }).name);
    expect(tables).toEqual(
      expect.arrayContaining([
        'audit_logs',
        'email_tokens',
        'generation_jobs',
        'model_configs',
        'model_grants',
        'node_sources',
        'nodes',
        'sessions',
        'threads',
        'user_settings',
        'users'
      ])
    );
  });

  it('allows multiple root messages while enforcing one generating node per thread', () => {
    const database = createInMemoryDatabase();
    db = database;
    seedUser(database);
    seedThread(database);
    seedNode(database, { id: 'root' });
    seedNode(database, { id: 'second-root' });

    const roots = database
      .prepare("SELECT id FROM nodes WHERE thread_id = 'thread-1' AND parent_id IS NULL AND kind = 'message' ORDER BY id")
      .all()
      .map((row) => (row as { id: string }).id);
    expect(roots).toEqual(['root', 'second-root']);
    expect(
      database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_nodes_one_root_per_thread'")
        .get()
    ).toBeUndefined();

    seedNode(database, { id: 'generating-1', parentId: 'root', status: 'generating' });
    expect(() => seedNode(database, { id: 'generating-2', parentId: 'root', status: 'generating' })).toThrow();
  });

  it('enforces ordered merge sources and cascades on delete', () => {
    db = createInMemoryDatabase();
    seedUser(db);
    seedThread(db);
    seedNode(db, { id: 'root' });
    seedNode(db, { id: 'a', parentId: 'root' });
    seedNode(db, { id: 'b', parentId: 'root' });
    seedNode(db, { id: 'merge', kind: 'merge' });

    db.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)').run('merge', 'a', 0);
    db.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)').run('merge', 'b', 1);

    expect(() =>
      db!.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)').run('merge', 'root', 0)
    ).toThrow();
    expect(() =>
      db!.prepare('INSERT INTO node_sources (node_id, source_node_id, position) VALUES (?, ?, ?)').run('merge', 'a', 2)
    ).toThrow();

    db.prepare('DELETE FROM nodes WHERE id = ?').run('a');
    const remainingSources = db
      .prepare('SELECT source_node_id FROM node_sources WHERE node_id = ?')
      .all('merge')
      .map((row) => (row as { source_node_id: string }).source_node_id);
    expect(remainingSources).toEqual(['b']);
  });

  it('enforces model ownership and grant uniqueness', () => {
    db = createInMemoryDatabase();
    seedUser(db, 'user-1');
    seedUser(db, 'admin-1', 'admin');
    const timestamp = now();

    expect(() =>
      db!.prepare(
        `INSERT INTO model_configs
         (id, source, owner_user_id, name, base_url, provider_model, context_window, max_output, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run('bad-user-model', 'user', null, 'Bad', 'http://localhost', 'm', 1000, 100, timestamp, timestamp)
    ).toThrow();

    db.prepare(
      `INSERT INTO model_configs
       (id, source, owner_user_id, created_by, name, base_url, provider_model, context_window, max_output, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run('granted-model', 'admin_granted', null, 'admin-1', 'Granted', 'http://localhost', 'm', 1000, 100, timestamp, timestamp);

    db.prepare('INSERT INTO model_grants (model_id, user_id, granted_by, created_at) VALUES (?, ?, ?, ?)').run(
      'granted-model',
      'user-1',
      'admin-1',
      timestamp
    );
    expect(() =>
      db!.prepare('INSERT INTO model_grants (model_id, user_id, granted_by, created_at) VALUES (?, ?, ?, ?)').run(
        'granted-model',
        'user-1',
        'admin-1',
        timestamp
      )
    ).toThrow();
  });
});
