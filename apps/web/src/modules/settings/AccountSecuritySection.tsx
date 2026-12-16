import { useState, type FormEvent } from 'react';
import { CheckCircle2, LoaderCircle, ShieldCheck } from 'lucide-react';
import type { UserSummary } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { authApi } from '../auth/auth-api';

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

export function AccountSecuritySection({
  user,
  online
}: {
  user: UserSummary;
  online: boolean;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    if (!online) {
      return;
    }
    if (newPassword.length < 10) {
      setError('新密码至少需要 10 个字符。');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致。');
      return;
    }

    setPending(true);
    try {
      const response = await authApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setNotice(response.message || '密码已修改。其他设备上的登录会话已失效。');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="settings-section" id="account-security" aria-labelledby="account-security-title">
      <div className="settings-section-head">
        <div className="settings-section-heading">
          <span className="settings-section-icon" aria-hidden="true"><ShieldCheck size={18} /></span>
          <div>
            <h2 id="account-security-title">账号与安全</h2>
            <p>查看当前账号信息并修改登录密码。</p>
          </div>
        </div>
      </div>

      <dl className="settings-account-grid">
        <div><dt>登录邮箱</dt><dd>{user.email}</dd></div>
        <div><dt>账号角色</dt><dd>{user.role === 'admin' ? '管理员' : '普通用户'}</dd></div>
        <div><dt>邮箱状态</dt><dd>{user.emailVerified ? '已验证' : '未验证'}</dd></div>
        <div><dt>创建时间</dt><dd>{formatDateTime(user.createdAt)}</dd></div>
      </dl>

      <div className="settings-subsection">
        <div>
          <h3>修改密码</h3>
          <p>修改后，其他设备上的登录会话会立即失效，当前设备保持登录。</p>
        </div>
        {!online ? (
          <div className="settings-alert settings-alert-warning" role="status">
            当前离线，恢复连接后才能修改密码。
          </div>
        ) : null}
        {error ? <div className="settings-alert settings-alert-error" role="alert">{error}</div> : null}
        {notice ? (
          <div className="settings-alert settings-alert-success" role="status">
            <CheckCircle2 size={15} aria-hidden="true" /> {notice}
          </div>
        ) : null}
        <form className="settings-form" onSubmit={handleSubmit}>
          <label className="settings-field">
            <span>当前密码</span>
            <input
              type="password"
              value={currentPassword}
              onChange={(event) => setCurrentPassword(event.target.value)}
              autoComplete="current-password"
              required
            />
          </label>
          <label className="settings-field">
            <span>新密码（至少 10 个字符）</span>
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
              minLength={10}
              required
            />
          </label>
          <label className="settings-field">
            <span>确认新密码</span>
            <input
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              minLength={10}
              required
            />
          </label>
          <div className="settings-form-actions">
            <button
              type="submit"
              className="settings-primary-button"
              disabled={!online || pending || !currentPassword || !newPassword || !confirmPassword}
            >
              {pending ? <LoaderCircle className="settings-spin" size={15} aria-hidden="true" /> : null}
              {pending ? '正在修改…' : '修改密码'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
