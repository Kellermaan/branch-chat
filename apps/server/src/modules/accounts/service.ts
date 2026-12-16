import { clearAccountDataSchema, deleteAccountSchema } from '@branch-chat/shared';
import type { z } from 'zod';
import type { AuthService } from '../auth/service.js';
import { AppError } from '../infra/errors.js';
import type { AppDatabase } from '../persistence/db.js';

export type ClearAccountDataInput = z.infer<typeof clearAccountDataSchema>;
export type DeleteAccountInput = z.infer<typeof deleteAccountSchema>;

export interface AccountDataOverview {
  threadCount: number;
  nodeCount: number;
  mergeNodeCount: number;
  activeGenerationCount: number;
  personalModelCount: number;
  totalTokens: number;
  estimatedCost: number;
}

export interface ClearAccountDataResult {
  deletedThreadCount: number;
  deletedNodeCount: number;
  deletedSourceCount: number;
}

export interface DeleteAccountResult {
  deletedThreadCount: number;
  deletedNodeCount: number;
  deletedPersonalModelCount: number;
  deletedGrantCount: number;
}

export interface ClearAccountDataHooks {
  beforeClear?: (userId: string) => void;
}

export interface DeleteAccountHooks {
  beforeDelete?: (userId: string) => void;
}

interface NodeOverviewRow {
  node_count: number;
  merge_node_count: number;
  active_generation_count: number;
  total_tokens: number;
  estimated_cost: number;
}

export class AccountService {
  constructor(
    private readonly db: AppDatabase,
    private readonly auth: AuthService
  ) {}

  getOverview(userId: string): AccountDataOverview {
    const threads = this.db
      .prepare('SELECT COUNT(*) AS count FROM threads WHERE user_id = ?')
      .get(userId) as { count: number };
    const nodes = this.db
      .prepare(
        `SELECT COUNT(*) AS node_count,
                COALESCE(SUM(CASE WHEN kind = 'merge' THEN 1 ELSE 0 END), 0) AS merge_node_count,
                COALESCE(SUM(CASE WHEN status = 'generating' THEN 1 ELSE 0 END), 0) AS active_generation_count,
                COALESCE(SUM(COALESCE(prompt_tokens, 0) + COALESCE(completion_tokens, 0)), 0) AS total_tokens,
                COALESCE(SUM(COALESCE(cost_estimate, 0)), 0) AS estimated_cost
         FROM nodes
         WHERE user_id = ?`
      )
      .get(userId) as NodeOverviewRow;
    const personalModels = this.db
      .prepare(
        "SELECT COUNT(*) AS count FROM model_configs WHERE source = 'user' AND owner_user_id = ?"
      )
      .get(userId) as { count: number };

    return {
      threadCount: threads.count,
      nodeCount: nodes.node_count,
      mergeNodeCount: nodes.merge_node_count,
      activeGenerationCount: nodes.active_generation_count,
      personalModelCount: personalModels.count,
      totalTokens: nodes.total_tokens,
      estimatedCost: nodes.estimated_cost
    };
  }

  async clearConversationData(
    userId: string,
    input: ClearAccountDataInput,
    hooks?: ClearAccountDataHooks
  ): Promise<ClearAccountDataResult> {
    if (input.confirmText !== '清空全部会话数据') {
      throw new AppError(400, 'CONFIRMATION_REQUIRED', '请输入完整的确认文本以清空会话数据。');
    }
    await this.auth.verifyCurrentPassword(userId, input.currentPassword);
    hooks?.beforeClear?.(userId);

    let result: ClearAccountDataResult = {
      deletedThreadCount: 0,
      deletedNodeCount: 0,
      deletedSourceCount: 0
    };
    this.db.transaction(() => {
      result = {
        deletedThreadCount: (
          this.db.prepare('SELECT COUNT(*) AS count FROM threads WHERE user_id = ?').get(userId) as {
            count: number;
          }
        ).count,
        deletedNodeCount: (
          this.db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE user_id = ?').get(userId) as {
            count: number;
          }
        ).count,
        deletedSourceCount: (
          this.db
            .prepare(
              `SELECT COUNT(*) AS count
               FROM node_sources ns
               JOIN nodes n ON n.id = ns.node_id
               WHERE n.user_id = ?`
            )
            .get(userId) as { count: number }
        ).count
      };
      this.db.prepare('DELETE FROM threads WHERE user_id = ?').run(userId);
    })();

    return result;
  }

  async deleteAccount(
    userId: string,
    input: DeleteAccountInput,
    hooks?: DeleteAccountHooks
  ): Promise<DeleteAccountResult> {
    const user = await this.auth.verifyCurrentPassword(userId, input.currentPassword);
    if (user.role !== 'user') {
      throw new AppError(403, 'ADMIN_NOT_ALLOWED', '管理员账号不能通过普通账号入口删除。');
    }
    if (input.confirmEmail.trim().toLowerCase() !== user.email) {
      throw new AppError(400, 'CONFIRMATION_MISMATCH', '确认邮箱与当前账号不一致。');
    }
    hooks?.beforeDelete?.(userId);

    let result: DeleteAccountResult = {
      deletedThreadCount: 0,
      deletedNodeCount: 0,
      deletedPersonalModelCount: 0,
      deletedGrantCount: 0
    };
    this.db.transaction(() => {
      result = {
        deletedThreadCount: (
          this.db.prepare('SELECT COUNT(*) AS count FROM threads WHERE user_id = ?').get(userId) as {
            count: number;
          }
        ).count,
        deletedNodeCount: (
          this.db.prepare('SELECT COUNT(*) AS count FROM nodes WHERE user_id = ?').get(userId) as {
            count: number;
          }
        ).count,
        deletedPersonalModelCount: (
          this.db
            .prepare(
              "SELECT COUNT(*) AS count FROM model_configs WHERE source = 'user' AND owner_user_id = ?"
            )
            .get(userId) as { count: number }
        ).count,
        deletedGrantCount: (
          this.db.prepare('SELECT COUNT(*) AS count FROM model_grants WHERE user_id = ?').get(userId) as {
            count: number;
          }
        ).count
      };
      const deletion = this.db
        .prepare('DELETE FROM users WHERE id = ? AND role = ?')
        .run(userId, 'user');
      if (deletion.changes === 0) {
        throw new AppError(404, 'ACCOUNT_NOT_FOUND', '账号不存在。');
      }
    })();
    return result;
  }
}
