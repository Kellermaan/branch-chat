import type { ThreadDetail, ThreadSummary } from '@branch-chat/shared';
import { ApiError, apiRequest } from '../../lib/api';

export interface RenameThreadInput {
  title: string;
  version: number;
}

export interface DeleteThreadInput {
  version: number;
  confirm: true;
}

export const threadsApi = {
  list: async () =>
    (await apiRequest<{ threads: ThreadSummary[] }>('/api/threads')).threads,
  create: async (title?: string) =>
    (await apiRequest<{ thread: ThreadSummary }>('/api/threads', {
      method: 'POST',
      body: title ? { title } : {}
    })).thread,
  get: (threadId: string) =>
    apiRequest<ThreadDetail>(`/api/threads/${encodeURIComponent(threadId)}`),
  rename: async (threadId: string, input: RenameThreadInput) =>
    (await apiRequest<{ thread: ThreadSummary }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: 'PATCH',
      body: input
    })).thread,
  remove: (threadId: string, input: DeleteThreadInput) =>
    apiRequest<{ deletedNodeCount: number }>(`/api/threads/${encodeURIComponent(threadId)}`, {
      method: 'DELETE',
      body: input
    })
};

export function threadErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}
