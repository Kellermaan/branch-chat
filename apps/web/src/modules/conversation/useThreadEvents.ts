import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { GenerationJobView, ThreadDetail } from '@branch-chat/shared';
import { queryKeys } from '../../lib/query-keys';
import {
  applyJobToNodes,
  parseSseJson,
  type ThreadSnapshotEvent
} from './conversation-events';

export function useThreadEvents(threadId: string | undefined): void {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!threadId || typeof EventSource === 'undefined') {
      return;
    }
    const source = new EventSource(`/api/threads/${encodeURIComponent(threadId)}/events`);

    const handleSnapshot = (event: Event) => {
      const snapshot = parseSseJson<ThreadSnapshotEvent>((event as MessageEvent<string>).data);
      if (!snapshot) {
        return;
      }
      queryClient.setQueryData<ThreadDetail>(queryKeys.threads.detail(threadId), {
        thread: snapshot.thread,
        nodes: snapshot.nodes
      });
      void queryClient.invalidateQueries({ queryKey: queryKeys.threads.list });
      void queryClient.invalidateQueries({ queryKey: ['context'] });
    };

    const handleJob = (event: Event) => {
      const job = parseSseJson<GenerationJobView>((event as MessageEvent<string>).data);
      if (!job) {
        return;
      }
      queryClient.setQueryData<ThreadDetail>(queryKeys.threads.detail(threadId), (current) =>
        current ? { ...current, nodes: applyJobToNodes(current.nodes, job) } : current
      );
      if (job.status !== 'queued' && job.status !== 'running') {
        void queryClient.invalidateQueries({ queryKey: ['context'] });
      }
    };

    source.addEventListener('snapshot', handleSnapshot);
    source.addEventListener('job', handleJob);
    return () => {
      source.removeEventListener('snapshot', handleSnapshot);
      source.removeEventListener('job', handleJob);
      source.close();
    };
  }, [queryClient, threadId]);
}
