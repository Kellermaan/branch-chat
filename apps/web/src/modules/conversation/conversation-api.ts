import type { GenerationJobView, ModelRef, NodeKind, NodeStatus, NodeView } from '@branch-chat/shared';
import { apiRequest } from '../../lib/api';

export interface CreateNodeInput {
  parentId: string | null;
  question: string;
  model: ModelRef;
}

export interface RetryNodeInput {
  model: ModelRef;
  version: number;
}

export interface RenameNodeInput {
  title: string;
  version: number;
}

export interface DeleteNodeInput {
  version: number;
  confirmSubtree?: boolean;
}

export interface GenerationResult {
  node: NodeView;
  job: GenerationJobView;
}

export interface DeleteNodePreview {
  nodeId: string;
  title: string;
  descendantCount: number;
  nodeCount: number;
  nodeIds: string[];
  nodes: Array<{ id: string; title: string; kind: NodeKind; status: NodeStatus }>;
  includesLongAnswer: boolean;
}

export interface DeleteNodeResult {
  deletedNodeIds: string[];
  deletedNodeCount: number;
}

function nodePath(threadId: string, nodeId: string): string {
  return `/api/threads/${encodeURIComponent(threadId)}/nodes/${encodeURIComponent(nodeId)}`;
}

export const conversationApi = {
  create: (threadId: string, input: CreateNodeInput) =>
    apiRequest<GenerationResult>(`/api/threads/${encodeURIComponent(threadId)}/nodes`, {
      method: 'POST',
      body: input
    }),
  retry: (threadId: string, nodeId: string, input: RetryNodeInput) =>
    apiRequest<GenerationResult>(`${nodePath(threadId, nodeId)}/retry`, {
      method: 'POST',
      body: input
    }),
  stop: (threadId: string, nodeId: string) =>
    apiRequest<GenerationResult>(`${nodePath(threadId, nodeId)}/stop`, {
      method: 'POST'
    }),
  rename: async (threadId: string, nodeId: string, input: RenameNodeInput) =>
    (await apiRequest<{ node: NodeView }>(nodePath(threadId, nodeId), {
      method: 'PATCH',
      body: input
    })).node,
  deletePreview: async (threadId: string, nodeId: string) =>
    (await apiRequest<{ preview: DeleteNodePreview }>(`${nodePath(threadId, nodeId)}/delete-preview`)).preview,
  remove: (threadId: string, nodeId: string, input: DeleteNodeInput) =>
    apiRequest<DeleteNodeResult>(nodePath(threadId, nodeId), {
      method: 'DELETE',
      body: input
    })
};
