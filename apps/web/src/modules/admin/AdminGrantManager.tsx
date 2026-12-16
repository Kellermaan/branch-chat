import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  LoaderCircle,
  Search,
  UserMinus,
  UserPlus,
  X
} from 'lucide-react';
import type { AdminModelView } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { queryKeys } from '../../lib/query-keys';
import { adminApi, type AdminUserSummary } from './admin-api';

function messageFor(error: unknown): string {
  return error instanceof ApiError ? error.message : '操作失败，请稍后重试。';
}

export function AdminGrantManager({
  model,
  online,
  onClose,
  onUpdated
}: {
  model: AdminModelView;
  online: boolean;
  onClose: () => void;
  onUpdated: (model: AdminModelView) => void;
}) {
  const [draftQuery, setDraftQuery] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);

  const usersQuery = useQuery({
    queryKey: queryKeys.admin.users(searchQuery),
    queryFn: () => adminApi.users(searchQuery),
    enabled: online && searchQuery.length > 0
  });

  async function updateGrants(userIds: string[], pendingKey: string, successMessage: string) {
    setError(null);
    setNotice(null);
    setPendingUserId(pendingKey);
    try {
      const updated = await adminApi.setGrants(model.modelId, userIds);
      setNotice(successMessage);
      onUpdated(updated);
    } catch (caught) {
      setError(messageFor(caught));
    } finally {
      setPendingUserId(null);
    }
  }

  function handleSearch(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    const normalized = draftQuery.trim();
    if (!normalized) {
      setError('请输入用户邮箱关键字。');
      return;
    }
    if (normalized === searchQuery) {
      void usersQuery.refetch();
      return;
    }
    setSearchQuery(normalized);
  }

  function grantUser(user: AdminUserSummary) {
    const userIds = [...model.grants.map((grant) => grant.userId), user.id];
    void updateGrants(userIds, user.id, `已授权给 ${user.email}。`);
  }

  function revokeUser(userId: string, email: string) {
    const userIds = model.grants
      .filter((grant) => grant.userId !== userId)
      .map((grant) => grant.userId);
    void updateGrants(userIds, userId, `已撤销 ${email} 的授权。`);
  }

  const grantedIds = new Set(model.grants.map((grant) => grant.userId));
  const searchResults = (usersQuery.data ?? []).filter((user) => !grantedIds.has(user.id));
  const pending = pendingUserId !== null;

  return (
    <section
      className="admin-grants-panel"
      aria-labelledby={`admin-grants-title-${model.modelId}`}
    >
      <div className="admin-grants-head">
        <div>
          <h3 id={`admin-grants-title-${model.modelId}`}>管理授权：{model.name}</h3>
          <p>仅已授权用户可在新节点中选择该模型。撤销只影响之后的新调用，历史节点保持可读、可导出。</p>
        </div>
        <button type="button" className="admin-icon-button" onClick={onClose} aria-label="关闭授权管理" title="关闭">
          <X size={17} aria-hidden="true" />
        </button>
      </div>

      {!online ? (
        <div className="admin-alert admin-alert-warning" role="status">
          <AlertTriangle size={15} aria-hidden="true" /> 当前离线，无法搜索用户或修改授权；已输入的搜索内容会保留。
        </div>
      ) : null}
      {error ? (
        <div className="admin-alert admin-alert-error" role="alert">
          <AlertTriangle size={15} aria-hidden="true" /> {error}
        </div>
      ) : null}
      {notice ? (
        <div className="admin-alert admin-alert-success" role="status">
          <CheckCircle2 size={15} aria-hidden="true" /> {notice}
        </div>
      ) : null}

      <div className="admin-grants-section">
        <div className="admin-grants-section-head">
          <h4>已授权用户</h4>
          <span>{model.grants.length} 位</span>
        </div>
        {model.grants.length === 0 ? (
          <p className="admin-grants-empty">尚未授权任何用户。搜索账号后可将该模型开放给指定用户。</p>
        ) : (
          <ul className="admin-grant-list">
            {model.grants.map((grant) => (
              <li className="admin-grant-row" key={grant.userId}>
                <div>
                  <strong>{grant.email}</strong>
                  <span>授权于 {formatDateTime(grant.grantedAt)}</span>
                </div>
                <button
                  type="button"
                  className="admin-secondary-button admin-revoke-button"
                  onClick={() => revokeUser(grant.userId, grant.email)}
                  disabled={!online || pending}
                  aria-label={`撤销 ${grant.email} 的授权`}
                >
                  {pendingUserId === grant.userId ? (
                    <LoaderCircle className="admin-spin" size={15} aria-hidden="true" />
                  ) : (
                    <UserMinus size={15} aria-hidden="true" />
                  )}
                  撤销授权
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="admin-grants-section">
        <div className="admin-grants-section-head">
          <h4>添加授权</h4>
          <span>仅搜索普通账号</span>
        </div>
        <form className="admin-user-search" onSubmit={handleSearch}>
          <label className="admin-field">
            <span>按邮箱搜索用户</span>
            <input
              value={draftQuery}
              onChange={(event) => setDraftQuery(event.target.value)}
              placeholder="输入邮箱或邮箱片段"
              autoComplete="off"
            />
          </label>
          <button type="submit" className="admin-secondary-button" disabled={!online || pending}>
            {usersQuery.isFetching ? <LoaderCircle className="admin-spin" size={15} aria-hidden="true" /> : <Search size={15} aria-hidden="true" />}
            搜索用户
          </button>
        </form>

        {!searchQuery ? <p className="admin-grants-empty">输入邮箱关键字后搜索可授权的普通用户。</p> : null}
        {searchQuery && usersQuery.isPending ? (
          <p className="admin-loading" role="status">
            <LoaderCircle className="admin-spin" size={15} aria-hidden="true" /> 正在搜索用户…
          </p>
        ) : null}
        {searchQuery && usersQuery.isError ? (
          <div className="admin-alert admin-alert-error" role="alert">
            <AlertTriangle size={15} aria-hidden="true" /> {messageFor(usersQuery.error)}
            <button type="button" className="admin-inline-button" onClick={() => void usersQuery.refetch()}>重试</button>
          </div>
        ) : null}
        {searchQuery && !usersQuery.isPending && !usersQuery.isError && searchResults.length === 0 ? (
          <p className="admin-grants-empty">未找到可添加的普通用户，或匹配账号均已获得授权。</p>
        ) : null}
        {searchResults.length > 0 ? (
          <ul className="admin-grant-list">
            {searchResults.map((user) => (
              <li className="admin-grant-row" key={user.id}>
                <div>
                  <strong>{user.email}</strong>
                  <span>{user.emailVerified ? '邮箱已验证' : '邮箱未验证'}</span>
                </div>
                <button
                  type="button"
                  className="admin-secondary-button"
                  onClick={() => grantUser(user)}
                  disabled={!online || pending}
                  aria-label={`授权给 ${user.email}`}
                >
                  {pendingUserId === user.id ? (
                    <LoaderCircle className="admin-spin" size={15} aria-hidden="true" />
                  ) : (
                    <UserPlus size={15} aria-hidden="true" />
                  )}
                  授权
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </section>
  );
}
