import {
  truncateTitle,
  type NodeKind,
  type NodeSourceRef,
  type NodeStatus,
  type NodeView,
  type ModelSnapshot,
  type ThreadDetail,
  type ThreadSummary
} from '@branch-chat/shared';
import type { Clock } from '../infra/clock.js';
import { systemClock } from '../infra/clock.js';
import { AppError } from '../infra/errors.js';
import { newId } from '../infra/crypto.js';
import type { AppDatabase } from '../persistence/db.js';

interface ThreadRow {
  id: string;
  user_id: string;
  title: string;
  title_is_default: number;
  version: number;
  created_at: string;
  updated_at: string;
  node_count: number;
  generating_node_id: string | null;
}

interface NodeRow {
  id: string;
  thread_id: string;
  parent_id: string | null;
  kind: NodeKind;
  title: string;
  question: string;
  answer: string;
  status: NodeStatus;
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

export interface ThreadDeleteResult {
  deletedNodeCount: number;
}

export class ThreadService {
  constructor(
    private readonly db: AppDatabase,
    private readonly clock: Clock = systemClock,
    private readonly beforeDelete?: (userId: string, threadId: string) => void
  ) {}

  listThreads(userId: string): ThreadSummary[] {
    const rows = this.db
      .prepare(
        `SELECT t.*,
                (SELECT COUNT(*) FROM nodes n WHERE n.thread_id = t.id) AS node_count,
                (SELECT n.id FROM nodes n WHERE n.thread_id = t.id AND n.status = 'generating' LIMIT 1)
                  AS generating_node_id
         FROM threads t
         WHERE t.user_id = ?
         ORDER BY t.updated_at DESC, t.created_at DESC`
      )
      .all(userId) as ThreadRow[];
    return rows.map((row) => this.toThreadSummary(row));
  }

  createThread(userId: string, input: { title?: string } = {}): ThreadSummary {
    const id = newId();
    const now = this.clock.now();
    const title = input.title?.trim() || '新会话';
    this.db
      .prepare(
        `INSERT INTO threads (id, user_id, title, title_is_default, version, created_at, updated_at)
         VALUES (?, ?, ?, ?, 1, ?, ?)`
      )
      .run(id, userId, title, input.title ? 0 : 1, now, now);
    return this.getThreadSummary(userId, id);
  }

  getThread(userId: string, threadId: string): ThreadDetail {
    const thread = this.getThreadSummary(userId, threadId);
    const nodes = this.db
      .prepare('SELECT * FROM nodes WHERE thread_id = ? ORDER BY created_at, id')
      .all(threadId) as NodeRow[];
    const sourceRows = this.db
      .prepare(
        `SELECT ns.node_id, ns.source_node_id, ns.position, n.title, n.status
         FROM node_sources ns
         JOIN nodes n ON n.id = ns.source_node_id
         WHERE n.thread_id = ?
         ORDER BY ns.node_id, ns.position`
      )
      .all(threadId) as Array<{
      node_id: string;
      source_node_id: string;
      position: number;
      title: string;
      status: NodeStatus;
    }>;
    const sourcesByNode = new Map<string, NodeSourceRef[]>();
    for (const row of sourceRows) {
      const list = sourcesByNode.get(row.node_id) ?? [];
      list.push({
        nodeId: row.source_node_id,
        title: row.title,
        position: row.position,
        status: row.status
      });
      sourcesByNode.set(row.node_id, list);
    }
    return {
      thread,
      nodes: nodes.map((row) => this.toNodeView(row, sourcesByNode.get(row.id) ?? []))
    };
  }

  renameThread(
    userId: string,
    threadId: string,
    input: { title: string; version: number }
  ): ThreadSummary {
    const existing = this.findThread(userId, threadId);
    if (existing.version !== input.version) {
      throw new AppError(409, 'VERSION_CONFLICT', '会话已在其他位置更新，请刷新后重试。');
    }
    const now = this.clock.now();
    const result = this.db
      .prepare(
        `UPDATE threads
         SET title = ?, title_is_default = 0, version = version + 1, updated_at = ?
         WHERE id = ? AND user_id = ? AND version = ?`
      )
      .run(input.title.trim(), now, threadId, userId, input.version);
    if (result.changes === 0) {
      throw new AppError(409, 'VERSION_CONFLICT', '会话已在其他位置更新，请刷新后重试。');
    }
    return this.getThreadSummary(userId, threadId);
  }

  deleteThread(
    userId: string,
    threadId: string,
    input: { version: number; confirm: true }
  ): ThreadDeleteResult {
    const existing = this.findThread(userId, threadId);
    if (existing.version !== input.version) {
      throw new AppError(409, 'VERSION_CONFLICT', '会话已在其他位置更新，请刷新后重试。');
    }
    if (!input.confirm) {
      throw new AppError(400, 'CONFIRMATION_REQUIRED', '删除会话需要明确确认。');
    }

    this.beforeDelete?.(userId, threadId);
    let deletedNodeCount = 0;
    this.db.transaction(() => {
      deletedNodeCount = (
        this.db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE thread_id = ?').get(threadId) as {
          count: number;
        }
      ).count;
      const result = this.db
        .prepare('DELETE FROM threads WHERE id = ? AND user_id = ? AND version = ?')
        .run(threadId, userId, input.version);
      if (result.changes === 0) {
        throw new AppError(409, 'VERSION_CONFLICT', '会话已在其他位置更新，请刷新后重试。');
      }
    })();
    return { deletedNodeCount };
  }

  renameDefaultTitleIfNeeded(threadId: string, question: string): void {
    const now = this.clock.now();
    this.db
      .prepare(
        `UPDATE threads
         SET title = ?, title_is_default = 0, version = version + 1, updated_at = ?
         WHERE id = ? AND title_is_default = 1`
      )
      .run(truncateTitle(question, 80), now, threadId);
  }

  touchThread(threadId: string): void {
    this.db
      .prepare('UPDATE threads SET updated_at = ?, version = version + 1 WHERE id = ?')
      .run(this.clock.now(), threadId);
  }

  private findThread(userId: string, threadId: string): ThreadRow {
    const row = this.db
      .prepare(
        `SELECT t.*,
                (SELECT COUNT(*) FROM nodes n WHERE n.thread_id = t.id) AS node_count,
                (SELECT n.id FROM nodes n WHERE n.thread_id = t.id AND n.status = 'generating' LIMIT 1)
                  AS generating_node_id
         FROM threads t
         WHERE t.id = ? AND t.user_id = ?`
      )
      .get(threadId, userId) as ThreadRow | undefined;
    if (!row) {
      throw new AppError(404, 'THREAD_NOT_FOUND', '会话不存在。');
    }
    return row;
  }

  private getThreadSummary(userId: string, threadId: string): ThreadSummary {
    return this.toThreadSummary(this.findThread(userId, threadId));
  }

  private toThreadSummary(row: ThreadRow): ThreadSummary {
    return {
      id: row.id,
      title: row.title,
      nodeCount: row.node_count,
      generatingNodeId: row.generating_node_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      version: row.version
    };
  }

  private toNodeView(row: NodeRow, sources: NodeSourceRef[]): NodeView {
    return {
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
      sources
    };
  }
}
