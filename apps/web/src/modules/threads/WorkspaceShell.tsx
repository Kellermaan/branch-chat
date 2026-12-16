import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ThreadDetail, ThreadSummary } from '@branch-chat/shared';
import { queryKeys } from '../../lib/query-keys';
import { DeleteThreadDialog, RenameThreadDialog } from './ThreadDialogs';
import { ThreadSidebar } from './ThreadSidebar';
import { threadsApi } from './threads-api';
import { WorkspaceError, WorkspaceLoading } from './WorkspaceStates';
import './threads.css';

export interface WorkspaceOutletContext {
  threads: ThreadSummary[];
  loading: boolean;
  error: unknown;
  refetch: () => Promise<unknown>;
  createThread: () => Promise<ThreadSummary | null>;
  creatingThread: boolean;
  createError: unknown;
  openRenameThread: (thread: ThreadSummary) => void;
  openDeleteThread: (thread: ThreadSummary) => void;
}

export function useWorkspaceOutlet(): WorkspaceOutletContext {
  return useOutletContext<WorkspaceOutletContext>();
}

export function WorkspaceShell() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { threadId } = useParams();
  const [renaming, setRenaming] = useState<ThreadSummary | null>(null);
  const [deleting, setDeleting] = useState<ThreadSummary | null>(null);
  const threadsQuery = useQuery({ queryKey: queryKeys.threads.list, queryFn: threadsApi.list });
  const createMutation = useMutation({
    mutationFn: () => threadsApi.create(),
    onSuccess: (thread) => {
      queryClient.setQueryData<ThreadSummary[]>(queryKeys.threads.list, (current) => [
        thread,
        ...(current ?? []).filter((item) => item.id !== thread.id)
      ]);
      queryClient.setQueryData<ThreadDetail>(queryKeys.threads.detail(thread.id), {
        thread,
        nodes: []
      });
    }
  });
  const createThreadRequest = createMutation.mutateAsync;

  const createThread = useCallback(async () => {
    try {
      const thread = await createThreadRequest();
      navigate(`/workspace/${thread.id}`);
      return thread;
    } catch {
      return null;
    }
  }, [createThreadRequest, navigate]);

  const contextValue: WorkspaceOutletContext = {
    threads: threadsQuery.data ?? [],
    loading: threadsQuery.isPending,
    error: threadsQuery.error,
    refetch: threadsQuery.refetch,
    createThread,
    creatingThread: createMutation.isPending,
    createError: createMutation.error,
    openRenameThread: setRenaming,
    openDeleteThread: setDeleting
  };

  return (
    <div className="workspace-shell">
      <ThreadSidebar
        threads={contextValue.threads}
        activeThreadId={threadId ?? null}
        loading={contextValue.loading}
        error={contextValue.error}
        creating={contextValue.creatingThread}
        createError={contextValue.createError}
        onCreate={() => void createThread()}
        onRetry={() => void threadsQuery.refetch()}
        onRename={setRenaming}
        onDelete={setDeleting}
      />
      <div className="workspace-main">
        <Outlet context={contextValue} />
      </div>
      {renaming ? (
        <RenameThreadDialog
          thread={renaming}
          onCancel={() => setRenaming(null)}
          onSaved={() => setRenaming(null)}
        />
      ) : null}
      {deleting ? (
        <DeleteThreadDialog
          thread={deleting}
          onCancel={() => setDeleting(null)}
          onDeleted={(deletedId) => {
            setDeleting(null);
            if (threadId === deletedId) {
              navigate('/workspace', { replace: true });
            }
          }}
        />
      ) : null}
    </div>
  );
}

export function WorkspaceIndex() {
  const navigate = useNavigate();
  const { threads, loading, error, refetch, createThread, creatingThread, createError } = useWorkspaceOutlet();
  const startedRef = useRef(false);

  useEffect(() => {
    if (loading || error) {
      return;
    }
    if (threads.length > 0) {
      navigate(`/workspace/${threads[0].id}`, { replace: true });
      return;
    }
    if (!startedRef.current) {
      startedRef.current = true;
      void createThread();
    }
  }, [createThread, error, loading, navigate, threads]);

  if (loading) {
    return <WorkspaceLoading label="正在加载会话…" />;
  }
  if (error) {
    return <WorkspaceError title="无法加载会话列表" error={error} onRetry={() => void refetch()} />;
  }
  if (createError) {
    return (
      <WorkspaceError
        title="无法创建默认会话"
        error={createError}
        onRetry={() => {
          startedRef.current = true;
          void createThread();
        }}
      />
    );
  }
  return <WorkspaceLoading label={creatingThread ? '正在创建默认会话…' : '正在准备默认会话…'} />;
}
