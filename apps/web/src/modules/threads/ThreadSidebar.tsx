import { Link } from 'react-router-dom';
import {
  AlertCircle,
  GitBranch,
  LoaderCircle,
  Pencil,
  Plus,
  Trash2
} from 'lucide-react';
import type { ThreadSummary } from '@branch-chat/shared';
import { formatRelativeTime } from '../../lib/format';
import { useOnlineStatus } from '../../lib/hooks';
import { threadErrorMessage } from './threads-api';

export function ThreadSidebar({
  threads,
  activeThreadId,
  loading,
  error,
  creating,
  createError,
  onCreate,
  onRetry,
  onRename,
  onDelete
}: {
  threads: ThreadSummary[];
  activeThreadId: string | null;
  loading: boolean;
  error: unknown;
  creating: boolean;
  createError: unknown;
  onCreate: () => void;
  onRetry: () => void;
  onRename: (thread: ThreadSummary) => void;
  onDelete: (thread: ThreadSummary) => void;
}) {
  const online = useOnlineStatus();

  return (
    <aside className="thread-sidebar" aria-label="会话列表">
      <div className="thread-sidebar-brand">
        <span className="thread-brand-mark" aria-hidden="true">
          <GitBranch size={19} />
        </span>
        <span>Branch Chat</span>
      </div>
      <div className="thread-sidebar-create">
        <button
          type="button"
          className="thread-create-button"
          onClick={onCreate}
          disabled={creating || !online}
          title={!online ? '当前离线，无法创建会话' : '新建会话'}
        >
          {creating ? <LoaderCircle className="workspace-spin" size={16} aria-hidden="true" /> : <Plus size={16} aria-hidden="true" />}
          {creating ? '正在创建…' : '新建会话'}
        </button>
      </div>
      {!online ? (
        <div className="thread-sidebar-offline" role="status">
          当前离线，无法创建、重命名或删除会话。
        </div>
      ) : null}
      {createError ? (
        <div className="thread-sidebar-alert" role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{threadErrorMessage(createError)}</span>
          <button type="button" onClick={onCreate} disabled={!online}>重试</button>
        </div>
      ) : null}
      {error ? (
        <div className="thread-sidebar-alert" role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{threadErrorMessage(error)}</span>
          <button type="button" onClick={onRetry}>重试</button>
        </div>
      ) : null}
      <nav className="thread-list" aria-label="我的会话">
        {loading ? (
          <div className="thread-list-loading" role="status">
            <LoaderCircle className="workspace-spin" size={16} aria-hidden="true" />
            正在加载会话…
          </div>
        ) : null}
        {!loading && threads.length === 0 ? (
          <p className="thread-list-empty">还没有会话。创建后会在这里显示最近更新时间、节点数和生成状态。</p>
        ) : null}
        {threads.map((thread) => {
          const active = thread.id === activeThreadId;
          return (
            <div key={thread.id} className={`thread-item ${active ? 'thread-item-active' : ''}`}>
              <Link
                className="thread-item-link"
                to={`/workspace/${thread.id}`}
                aria-current={active ? 'page' : undefined}
              >
                <span className="thread-item-title">{thread.title}</span>
                <span className="thread-item-meta">
                  <span>{thread.nodeCount} 个节点</span>
                  <span>{formatRelativeTime(thread.updatedAt)}</span>
                </span>
                {thread.generatingNodeId ? (
                  <span className="thread-generating">
                    <LoaderCircle className="workspace-spin" size={12} aria-hidden="true" />
                    生成中
                  </span>
                ) : null}
              </Link>
              <div className="thread-item-actions">
                <button
                  type="button"
                  className="thread-icon-button"
                  title="重命名会话"
                  aria-label={`重命名 ${thread.title}`}
                  disabled={!online}
                  onClick={() => onRename(thread)}
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="thread-icon-button thread-icon-danger"
                  title="删除会话"
                  aria-label={`删除 ${thread.title}`}
                  disabled={!online}
                  onClick={() => onDelete(thread)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          );
        })}
      </nav>
      <div className="thread-sidebar-footer">
        <span>云端同步</span>
        <span>账号数据隔离</span>
      </div>
    </aside>
  );
}
