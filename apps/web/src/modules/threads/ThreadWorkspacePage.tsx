import { Outlet, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, Pencil, Trash2 } from 'lucide-react';
import type { ThreadDetail, ThreadSummary } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { useOnlineStatus } from '../../lib/hooks';
import { queryKeys } from '../../lib/query-keys';
import { AccountMenu } from './AccountMenu';
import { threadsApi } from './threads-api';
import type { WorkspaceOutletContext } from './WorkspaceShell';
import { WorkspaceError, WorkspaceLoading } from './WorkspaceStates';

export interface ThreadOutletContext {
  thread: ThreadSummary;
  detail: ThreadDetail;
  refetch: () => Promise<unknown>;
}

function SyncStatus({ fetching }: { fetching: boolean }) {
  const online = useOnlineStatus();
  const label = !online ? '离线' : fetching ? '同步中…' : '已同步';
  return (
    <span className={`thread-sync ${!online ? 'thread-sync-offline' : fetching ? 'thread-sync-busy' : ''}`} role="status" aria-live="polite">
      <span className="thread-sync-dot" aria-hidden="true" />
      {label}
    </span>
  );
}

export function ThreadWorkspacePage() {
  const { threadId } = useParams();
  const navigate = useNavigate();
  const online = useOnlineStatus();
  const { openRenameThread, openDeleteThread } = useOutletContext<WorkspaceOutletContext>();
  const detailQuery = useQuery({
    queryKey: queryKeys.threads.detail(threadId ?? ''),
    queryFn: () => threadsApi.get(threadId!),
    enabled: Boolean(threadId)
  });

  if (!threadId) {
    return <WorkspaceLoading />;
  }
  if (detailQuery.isPending) {
    return <WorkspaceLoading label="正在加载会话…" />;
  }
  if (detailQuery.isError) {
    if (detailQuery.error instanceof ApiError && detailQuery.error.status === 404) {
      return (
        <main className="workspace-state" role="alert">
          <AlertCircle size={24} aria-hidden="true" />
          <h1>会话不存在</h1>
          <p>该会话可能已被删除，或当前账号无权访问。</p>
          <button type="button" className="workspace-secondary-button" onClick={() => navigate('/workspace', { replace: true })}>
            返回会话列表
          </button>
        </main>
      );
    }
    return (
      <WorkspaceError
        title="无法加载会话"
        error={detailQuery.error}
        onRetry={() => void detailQuery.refetch()}
      />
    );
  }

  const detail = detailQuery.data;
  const thread = detail.thread;

  return (
    <div className="thread-workspace">
      <header className="thread-topbar">
        <div className="thread-topbar-title-wrap">
          <h1 className="thread-topbar-title" title={thread.title}>{thread.title}</h1>
          <span className="thread-topbar-count">{detail.nodes.length} 个节点</span>
        </div>
        <div className="thread-topbar-actions">
          <SyncStatus fetching={detailQuery.isFetching} />
          <button
            type="button"
            className="workspace-icon-button"
            title={online ? '重命名会话' : '当前离线，无法重命名会话'}
            aria-label="重命名当前会话"
            disabled={!online}
            onClick={() => openRenameThread(thread)}
          >
            <Pencil size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="workspace-icon-button workspace-icon-danger"
            title={online ? '删除会话' : '当前离线，无法删除会话'}
            aria-label="删除当前会话"
            disabled={!online}
            onClick={() => openDeleteThread(thread)}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
          <AccountMenu />
        </div>
      </header>
      <div className="thread-workspace-content">
        <Outlet context={{ thread, detail, refetch: detailQuery.refetch } satisfies ThreadOutletContext} />
      </div>
    </div>
  );
}

export function useThreadOutlet(): ThreadOutletContext {
  return useOutletContext<ThreadOutletContext>();
}

export function ThreadContentPlaceholder() {
  const { detail } = useThreadOutlet();
  return (
    <main className="thread-content-placeholder">
      <p>{detail.nodes.length === 0 ? '这是空会话。输入第一条问题后，画布会创建根节点。' : '画布模块正在接入当前会话。'}</p>
    </main>
  );
}
