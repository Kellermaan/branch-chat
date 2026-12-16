import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  GitBranch,
  LoaderCircle,
  LockKeyhole,
  Mail,
  Send
} from 'lucide-react';
import type { UserSummary } from '@branch-chat/shared';
import { ApiError } from '../../lib/api';
import { useAuth } from './AuthProvider';
import { authApi } from './auth-api';
import './auth.css';

function safeReturnTo(value: string | null): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//')) {
    return null;
  }
  return value;
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return '操作失败，请稍后重试。';
}

function AuthFrame({ children }: { children: ReactNode }) {
  return (
    <main className="auth-page">
      <section className="auth-brand-panel" aria-label="Branch Chat">
        <div className="auth-brand-mark">
          <GitBranch size={22} aria-hidden="true" />
          <span>Branch Chat</span>
        </div>
        <div className="auth-brand-copy">
          <h1>让每一条探索路径都清楚可回看</h1>
          <p>从任意已完成节点继续分叉，把多条思考路径显式汇合，并在发送前看清上下文边界。</p>
        </div>
        <ul className="auth-brand-points">
          <li>每个账号拥有独立的云端个人工作区</li>
          <li>系统模型、管理员授权模型与自有模型自由选择</li>
          <li>模型密钥仅在服务端加密使用，不进入浏览器回显</li>
        </ul>
      </section>
      <section className="auth-form-panel">
        <div className="auth-form-wrap">{children}</div>
      </section>
    </main>
  );
}

function FormMessage({ kind, children }: { kind: 'error' | 'success'; children: ReactNode }) {
  const Icon = kind === 'error' ? AlertCircle : CheckCircle2;
  return (
    <div className={`auth-message auth-message-${kind}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={16} aria-hidden="true" />
      <div>{children}</div>
    </div>
  );
}

function PasswordInput({
  id,
  value,
  onChange,
  autoComplete,
  placeholder
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: string;
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="auth-input-with-icon">
      <LockKeyhole size={16} aria-hidden="true" />
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        required
      />
      <button
        type="button"
        className="auth-icon-button"
        onClick={() => setVisible((current) => !current)}
        aria-label={visible ? '隐藏密码' : '显示密码'}
        title={visible ? '隐藏密码' : '显示密码'}
      >
        {visible ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
      </button>
    </div>
  );
}

function SubmitButton({ pending, children }: { pending: boolean; children: ReactNode }) {
  return (
    <button className="auth-submit-button" type="submit" disabled={pending}>
      {pending ? <LoaderCircle className="auth-spin" size={17} aria-hidden="true" /> : <Send size={17} aria-hidden="true" />}
      {children}
    </button>
  );
}

export function LoginPage() {
  const { login, user } = useAuth();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const returnTo = safeReturnTo(searchParams.get('returnTo'));

  useEffect(() => {
    if (user) {
      navigate(returnTo ?? (user.role === 'admin' ? '/admin' : '/workspace'), { replace: true });
    }
  }, [navigate, returnTo, user]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      const loggedIn = await login(email, password);
      navigate(returnTo ?? (loggedIn.role === 'admin' ? '/admin' : '/workspace'), { replace: true });
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame>
      <div className="auth-heading">
        <p className="auth-eyebrow">欢迎回来</p>
        <h2>登录 Branch Chat</h2>
        <p>登录后继续访问你的云端对话画布。</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        <label className="auth-field" htmlFor="login-email">
          <span>邮箱</span>
          <div className="auth-input-with-icon">
            <Mail size={16} aria-hidden="true" />
            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="name@example.com"
              required
            />
          </div>
        </label>
        <label className="auth-field" htmlFor="login-password">
          <span>密码</span>
          <PasswordInput
            id="login-password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            placeholder="输入密码"
          />
        </label>
        <div className="auth-form-links">
          <Link to="/forgot-password">忘记密码？</Link>
        </div>
        <SubmitButton pending={pending}>{pending ? '正在登录…' : '登录'}</SubmitButton>
      </form>
      <p className="auth-switch">
        还没有账号？<Link to="/register">创建账号</Link>
      </p>
    </AuthFrame>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [devUrl, setDevUrl] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    if (password.length < 10) {
      setError('密码至少需要 10 个字符。');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的密码不一致。');
      return;
    }
    setPending(true);
    try {
      const response = await authApi.register({ email, password });
      setMessage(response.message);
      setDevUrl(response.devVerificationUrl ?? null);
      setPassword('');
      setConfirmPassword('');
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame>
      <div className="auth-heading">
        <p className="auth-eyebrow">创建个人工作区</p>
        <h2>注册 Branch Chat</h2>
        <p>使用邮箱注册，完成验证后即可开始第一条探索。</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit} noValidate>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        {message ? (
          <FormMessage kind="success">
            <span>{message}</span>
            {devUrl ? (
              <a className="auth-inline-link" href={devUrl}>
                开发环境：立即验证邮箱 <ExternalLink size={13} aria-hidden="true" />
              </a>
            ) : null}
          </FormMessage>
        ) : null}
        <label className="auth-field" htmlFor="register-email">
          <span>邮箱</span>
          <div className="auth-input-with-icon">
            <Mail size={16} aria-hidden="true" />
            <input
              id="register-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="name@example.com"
              required
            />
          </div>
        </label>
        <label className="auth-field" htmlFor="register-password">
          <span>密码</span>
          <PasswordInput
            id="register-password"
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            placeholder="至少 10 个字符"
          />
        </label>
        <label className="auth-field" htmlFor="register-confirm">
          <span>确认密码</span>
          <PasswordInput
            id="register-confirm"
            value={confirmPassword}
            onChange={setConfirmPassword}
            autoComplete="new-password"
            placeholder="再次输入密码"
          />
        </label>
        <SubmitButton pending={pending}>{pending ? '正在发送验证邮件…' : '注册并发送验证邮件'}</SubmitButton>
      </form>
      <div className="auth-secondary-actions">
        <button type="button" className="auth-text-button" onClick={() => navigate('/verify-email')}>
          已有验证链接？前往验证
        </button>
      </div>
      <p className="auth-switch">
        已有账号？<Link to="/login">直接登录</Link>
      </p>
    </AuthFrame>
  );
}

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get('token') ?? '');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState<'idle' | 'verifying' | 'success' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [devUrl, setDevUrl] = useState<string | null>(null);
  const [verifiedUser, setVerifiedUser] = useState<UserSummary | null>(null);
  const attemptedToken = useRef<string | null>(null);

  useEffect(() => {
    const initialToken = searchParams.get('token');
    if (!initialToken || attemptedToken.current === initialToken) {
      return;
    }
    attemptedToken.current = initialToken;
    setStatus('verifying');
    setMessage(null);
    authApi
      .verifyEmail(initialToken)
      .then((response) => {
        setVerifiedUser(response.user);
        setStatus('success');
      })
      .catch((caught) => {
        setMessage(errorMessage(caught));
        setStatus('error');
      });
  }, [searchParams]);

  async function handleVerify(event: FormEvent) {
    event.preventDefault();
    if (!token.trim()) {
      setMessage('请输入验证令牌。');
      setStatus('error');
      return;
    }
    setStatus('verifying');
    setMessage(null);
    try {
      const response = await authApi.verifyEmail(token.trim());
      setVerifiedUser(response.user);
      setStatus('success');
    } catch (caught) {
      setMessage(errorMessage(caught));
      setStatus('error');
    }
  }

  async function handleResend(event: FormEvent) {
    event.preventDefault();
    setMessage(null);
    setDevUrl(null);
    try {
      const response = await authApi.resendVerification(email);
      setMessage(response.message);
      setDevUrl(response.devVerificationUrl ?? null);
    } catch (caught) {
      setMessage(errorMessage(caught));
      setStatus('error');
    }
  }

  return (
    <AuthFrame>
      <div className="auth-heading">
        <p className="auth-eyebrow">邮箱验证</p>
        <h2>验证你的账号</h2>
        <p>打开邮件中的验证链接，或在此输入链接里的令牌。</p>
      </div>
      {status === 'success' ? (
        <FormMessage kind="success">
          <span>{verifiedUser?.email ?? '邮箱'} 已完成验证，现在可以登录工作区。</span>
        </FormMessage>
      ) : null}
      {status === 'verifying' ? (
        <div className="auth-message auth-message-neutral" role="status">
          <LoaderCircle className="auth-spin" size={16} aria-hidden="true" />
          <span>正在验证邮箱…</span>
        </div>
      ) : null}
      {message && status !== 'success' ? (
        <FormMessage kind={status === 'error' ? 'error' : 'success'}>
          <span>{message}</span>
          {devUrl ? (
            <a className="auth-inline-link" href={devUrl}>
              开发环境：打开验证链接 <ExternalLink size={13} aria-hidden="true" />
            </a>
          ) : null}
        </FormMessage>
      ) : null}
      {status !== 'success' ? (
        <form className="auth-form" onSubmit={handleVerify}>
          <label className="auth-field" htmlFor="verify-token">
            <span>验证令牌</span>
            <input
              id="verify-token"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="粘贴验证链接中的 token"
              autoComplete="off"
            />
          </label>
          <SubmitButton pending={status === 'verifying'}>验证邮箱</SubmitButton>
        </form>
      ) : null}
      <div className="auth-divider"><span>没有收到邮件？</span></div>
      <form className="auth-form auth-form-compact" onSubmit={handleResend}>
        <label className="auth-field" htmlFor="resend-email">
          <span>重新发送验证邮件</span>
          <div className="auth-input-with-icon">
            <Mail size={16} aria-hidden="true" />
            <input
              id="resend-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="注册邮箱"
              required
            />
          </div>
        </label>
        <button className="auth-secondary-button" type="submit">重新发送</button>
      </form>
      <p className="auth-switch">
        <Link to="/login">返回登录</Link>
      </p>
    </AuthFrame>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [devUrl, setDevUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setPending(true);
    try {
      const response = await authApi.forgotPassword(email);
      setMessage(response.message);
      setDevUrl(response.devResetUrl ?? null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame>
      <Link className="auth-back-link" to="/login"><ArrowLeft size={15} aria-hidden="true" /> 返回登录</Link>
      <div className="auth-heading">
        <p className="auth-eyebrow">账号恢复</p>
        <h2>找回密码</h2>
        <p>输入注册邮箱。如果账号存在，我们会发送一封重置密码邮件。</p>
      </div>
      <form className="auth-form" onSubmit={handleSubmit}>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        {message ? (
          <FormMessage kind="success">
            <span>{message}</span>
            {devUrl ? (
              <a className="auth-inline-link" href={devUrl}>
                开发环境：打开重置链接 <ExternalLink size={13} aria-hidden="true" />
              </a>
            ) : null}
          </FormMessage>
        ) : null}
        <label className="auth-field" htmlFor="forgot-email">
          <span>邮箱</span>
          <div className="auth-input-with-icon">
            <Mail size={16} aria-hidden="true" />
            <input
              id="forgot-email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              placeholder="name@example.com"
              required
            />
          </div>
        </label>
        <SubmitButton pending={pending}>{pending ? '正在发送…' : '发送重置邮件'}</SubmitButton>
      </form>
    </AuthFrame>
  );
}

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const [token, setToken] = useState(searchParams.get('token') ?? '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);
  const [pending, setPending] = useState(false);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (password.length < 10) {
      setError('新密码至少需要 10 个字符。');
      return;
    }
    if (password !== confirmPassword) {
      setError('两次输入的新密码不一致。');
      return;
    }
    setPending(true);
    try {
      await authApi.resetPassword(token.trim(), password);
      setSuccess(true);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthFrame>
      <Link className="auth-back-link" to="/login"><ArrowLeft size={15} aria-hidden="true" /> 返回登录</Link>
      <div className="auth-heading">
        <p className="auth-eyebrow">设置新密码</p>
        <h2>重置密码</h2>
        <p>重置成功后，旧登录会话将失效，请使用新密码重新登录。</p>
      </div>
      {success ? (
        <FormMessage kind="success">
          <span>密码已重置。</span>
          <Link className="auth-inline-link" to="/login">前往登录</Link>
        </FormMessage>
      ) : (
        <form className="auth-form" onSubmit={handleSubmit}>
          {error ? <FormMessage kind="error">{error}</FormMessage> : null}
          <label className="auth-field" htmlFor="reset-token">
            <span>重置令牌</span>
            <input
              id="reset-token"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="粘贴重置链接中的 token"
              autoComplete="off"
              required
            />
          </label>
          <label className="auth-field" htmlFor="reset-password">
            <span>新密码</span>
            <PasswordInput
              id="reset-password"
              value={password}
              onChange={setPassword}
              autoComplete="new-password"
              placeholder="至少 10 个字符"
            />
          </label>
          <label className="auth-field" htmlFor="reset-confirm">
            <span>确认新密码</span>
            <PasswordInput
              id="reset-confirm"
              value={confirmPassword}
              onChange={setConfirmPassword}
              autoComplete="new-password"
              placeholder="再次输入新密码"
            />
          </label>
          <SubmitButton pending={pending}>{pending ? '正在重置…' : '重置密码'}</SubmitButton>
        </form>
      )}
    </AuthFrame>
  );
}

export function UnverifiedPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [devUrl, setDevUrl] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!user) {
    return null;
  }

  async function resend() {
    setPending(true);
    setError(null);
    setMessage(null);
    try {
      const response = await authApi.resendVerification(user!.email);
      setMessage(response.message);
      setDevUrl(response.devVerificationUrl ?? null);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setPending(false);
    }
  }

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <AuthFrame>
      <div className="auth-heading">
        <p className="auth-eyebrow">还差一步</p>
        <h2>请验证你的邮箱</h2>
        <p>验证完成后才能创建会话和发起生成。当前账号：{user.email}</p>
      </div>
      {error ? <FormMessage kind="error">{error}</FormMessage> : null}
      {message ? (
        <FormMessage kind="success">
          <span>{message}</span>
          {devUrl ? (
            <a className="auth-inline-link" href={devUrl}>
              开发环境：立即验证邮箱 <ExternalLink size={13} aria-hidden="true" />
            </a>
          ) : null}
        </FormMessage>
      ) : null}
      <div className="auth-stack">
        <button className="auth-submit-button" type="button" onClick={resend} disabled={pending}>
          {pending ? <LoaderCircle className="auth-spin" size={17} aria-hidden="true" /> : <Mail size={17} aria-hidden="true" />}
          {pending ? '正在发送…' : '重新发送验证邮件'}
        </button>
        <Link className="auth-secondary-button" to="/verify-email">我已有验证令牌</Link>
        <button className="auth-text-button auth-logout-button" type="button" onClick={handleLogout}>
          退出登录
        </button>
      </div>
    </AuthFrame>
  );
}
