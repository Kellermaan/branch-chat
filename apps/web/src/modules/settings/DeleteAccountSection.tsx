import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertTriangle, LoaderCircle, Trash2 } from 'lucide-react';
import type { UserSummary } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { useAuth } from '../auth/AuthProvider';
import { accountApi } from '../export/export-api';

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

export function DeleteAccountSection({ user, online }: { user: UserSummary; online: boolean }) {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [confirmEmail, setConfirmEmail] = useState('');
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleDelete(event: FormEvent) {
    event.preventDefault();
    if (!online) {
      return;
    }
    setError(null);
    setPending(true);
    try {
      await accountApi.deleteAccount(currentPassword, confirmEmail);
      await logout();
      navigate('/login', { replace: true });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  if (user.role !== 'user') {
    return (
      <section className="settings-section settings-delete-section" id="delete-account" aria-labelledby="delete-account-title">
        <div className="settings-section-heading">
          <span className="settings-section-icon settings-section-icon-danger" aria-hidden="true"><Trash2 size={18} /></span>
          <div>
            <h2 id="delete-account-title">删除账号</h2>
            <p>管理员账号由部署方维护，不能通过普通账号设置删除。</p>
          </div>
        </div>
      </section>
    );
  }

  const canDelete = online && !pending && Boolean(currentPassword) &&
    confirmEmail.trim().toLowerCase() === user.email.toLowerCase() && acknowledged;

  return (
    <section className="settings-section settings-delete-section" id="delete-account" aria-labelledby="delete-account-title">
      <div className="settings-section-heading">
        <span className="settings-section-icon settings-section-icon-danger" aria-hidden="true"><Trash2 size={18} /></span>
        <div>
          <h2 id="delete-account-title">删除账号</h2>
          <p>永久删除当前账号及全部相关数据，此操作不可恢复。</p>
        </div>
      </div>
      <div className="settings-alert settings-alert-danger" role="note">
        <AlertTriangle size={16} aria-hidden="true" />
        <span>删除后将立即退出登录，并清除会话、节点、个人模型配置、管理员授权关系和全部登录会话。系统模型及其他用户数据不受影响。</span>
      </div>
      {!online ? (
        <div className="settings-alert settings-alert-warning" role="status">当前离线，恢复连接后才能删除账号。</div>
      ) : null}
      {error ? <div className="settings-alert settings-alert-error" role="alert">{error}</div> : null}
      <form className="settings-form" onSubmit={handleDelete}>
        <label className="settings-field">
          <span>当前账号密码</span>
          <input
            type="password"
            value={currentPassword}
            onChange={(event) => setCurrentPassword(event.target.value)}
            autoComplete="current-password"
          />
        </label>
        <label className="settings-field">
          <span>输入当前账号邮箱 {user.email} 确认</span>
          <input
            value={confirmEmail}
            onChange={(event) => setConfirmEmail(event.target.value)}
            autoComplete="off"
            placeholder={user.email}
          />
        </label>
        <label className="settings-checkbox">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(event) => setAcknowledged(event.target.checked)}
          />
          <span>我确认删除账号后无法恢复，并已导出需要保留的账号备份</span>
        </label>
        <div className="settings-form-actions">
          <button type="submit" className="settings-danger-button" disabled={!canDelete}>
            {pending ? <LoaderCircle className="settings-spin" size={15} aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
            {pending ? '正在删除账号…' : '永久删除账号'}
          </button>
        </div>
      </form>
    </section>
  );
}
