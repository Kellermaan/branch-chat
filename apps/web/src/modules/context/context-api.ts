import type { ContextPreview, ModelRef } from '@branch-chat/shared';
import { apiRequest } from '../../lib/api';

export interface ContextPreviewInput {
  parentId?: string | null;
  sourceNodeIds?: string[];
  question: string;
  model: ModelRef;
}

export const contextApi = {
  preview: async (threadId: string, input: ContextPreviewInput) =>
    (await apiRequest<{ preview: ContextPreview }>(
      `/api/threads/${encodeURIComponent(threadId)}/context/preview`,
      { method: 'POST', body: input }
    )).preview,
  node: async (threadId: string, nodeId: string) =>
    (await apiRequest<{ preview: ContextPreview }>(
      `/api/threads/${encodeURIComponent(threadId)}/nodes/${encodeURIComponent(nodeId)}/context`
    )).preview
};
