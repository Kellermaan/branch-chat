import type { AdminModelView } from '@branch-chat/shared';
import { apiRequest } from '../../lib/api';

export interface AdminUserSummary {
  id: string;
  email: string;
  role: 'user';
  emailVerified: boolean;
  createdAt: string;
}

export interface AdminAuditLog {
  id: string;
  actorUserId: string | null;
  action: string;
  targetType: string;
  targetId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminModelFields {
  name: string;
  baseUrl: string;
  providerModel: string;
  contextWindow: number;
  maxOutput: number;
  inputPricePer1M: number | null;
  outputPricePer1M: number | null;
}

export interface CreateAdminModelInput extends AdminModelFields {
  source: 'system' | 'admin_granted';
  apiKey: string;
  currentPassword: string;
  enabled?: boolean;
  grantedUserIds?: string[];
}

export interface UpdateAdminModelInput extends Partial<AdminModelFields> {
  apiKey?: string;
  currentPassword?: string;
  enabled?: boolean;
  version: number;
  grantedUserIds?: string[];
}

export const adminApi = {
  models: async () =>
    (await apiRequest<{ models: AdminModelView[] }>('/api/admin/models')).models,
  createModel: async (input: CreateAdminModelInput) =>
    (await apiRequest<{ model: AdminModelView }>('/api/admin/models', {
      method: 'POST',
      body: input
    })).model,
  updateModel: async (modelId: string, input: UpdateAdminModelInput) =>
    (await apiRequest<{ model: AdminModelView }>(
      `/api/admin/models/${encodeURIComponent(modelId)}`,
      { method: 'PATCH', body: input }
    )).model,
  setGrants: async (modelId: string, userIds: string[]) =>
    (await apiRequest<{ model: AdminModelView }>(
      `/api/admin/models/${encodeURIComponent(modelId)}/grants`,
      { method: 'PUT', body: { userIds } }
    )).model,
  users: async (query = '') => {
    const normalized = query.trim();
    const path = normalized
      ? `/api/admin/users?query=${encodeURIComponent(normalized)}`
      : '/api/admin/users';
    return (await apiRequest<{ users: AdminUserSummary[] }>(path)).users;
  },
  auditLogs: async (limit = 100) =>
    (await apiRequest<{ logs: AdminAuditLog[] }>(`/api/admin/audit-logs?limit=${limit}`)).logs
};
