import type { GenerationJobView, NodeStatus, NodeView, ThreadDetail } from '@branch-chat/shared';

export interface ThreadSnapshotEvent {
  thread: ThreadDetail['thread'];
  nodes: NodeView[];
  job: GenerationJobView | null;
}

export function jobStatusToNodeStatus(status: GenerationJobView['status']): NodeStatus {
  return status === 'queued' || status === 'running' ? 'generating' : status;
}

export function applyJobToNodes(nodes: NodeView[], job: GenerationJobView): NodeView[] {
  return nodes.map((node) => {
    if (node.id !== job.nodeId) {
      return node;
    }
    const status = jobStatusToNodeStatus(job.status);
    return {
      ...node,
      status,
      answer: job.partialAnswer,
      errorMessage: status === 'failed' || status === 'interrupted' ? job.errorMessage : null,
      completedAt: status === 'completed' ? job.finishedAt ?? node.completedAt : null
    };
  });
}

export function parseSseJson<T>(data: string): T | null {
  try {
    return JSON.parse(data) as T;
  } catch {
    return null;
  }
}
