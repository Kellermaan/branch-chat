import type { ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LoaderCircle, Settings, ShieldCheck, WifiOff } from 'lucide-react';
import type { UserSummary } from '@branch-chat/shared';
import { useOnlineStatus } from '../../lib/hooks';
import { useAuth } from '../auth/AuthProvider';
import {
  ForgotPasswordPage,
  LoginPage,
  RegisterPage,
  ResetPasswordPage,
  UnverifiedPage,
  VerifyEmailPage
} from '../auth/AuthPages';
import { ConversationWorkspaceRoute } from '../conversation/ConversationWorkspace';
import { ThreadWorkspacePage } from '../threads/ThreadWorkspacePage';
import { WorkspaceIndex, WorkspaceShell } from '../threads/WorkspaceShell';
import './shell.css';

function homeFor(user: UserSummary): string {
  return user.role === 'admin' ? '/admin' : '/workspace';
}

function LoadingScreen({ label = '正在确认登录状态…' }: { label?: string }) {
  return (
    <main className="shell-loading" role="status">
      <LoaderCircle className="shell-spin" size={22} aria-hidden="true" />
      <span>{label}</span>
    </main>
  );
}

function loginRedirect(location: { pathname: string; search: string }) {
  const returnTo = `${location.pathname}${location.search}`;
  return `/login?returnTo=${encodeURIComponent(returnTo)}`;
}

function RequireVerifiedAccount({
  adminOnly,
  children
}: {
  adminOnly: boolean;
  children: ReactNode;
}) {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <LoadingScreen />;
  }
  if (!user) {
    return <Navigate to={loginRedirect(location)} replace />;
  }
  if (!user.emailVerified) {
    return <Navigate to="/unverified" replace />;
  }
  if (adminOnly && user.role !== 'admin') {
    return <Navigate to="/workspace" replace />;
  }
  if (!adminOnly && user.role === 'admin') {
    return <Navigate to="/admin" replace />;
  }
  return <>{children}</>;
}

function RequireUnverifiedAccount() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <LoadingScreen />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (user.emailVerified) {
    return <Navigate to={homeFor(user)} replace />;
  }
  return <UnverifiedPage />;
}

function HomeRedirect() {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <LoadingScreen />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  if (!user.emailVerified) {
    return <Navigate to="/unverified" replace />;
  }
  return <Navigate to={homeFor(user)} replace />;
}

function OfflineBanner() {
  const online = useOnlineStatus();
  if (online) {
    return null;
  }
  return (
    <div className="shell-offline-banner" role="status" aria-live="polite">
      <WifiOff size={16} aria-hidden="true" />
      <span>当前离线，无法保存修改。已填写内容会保留到重新连接。</span>
    </div>
  );
}

function WorkspaceSettingsPlaceholder() {
  return (
    <main className="shell-inline-placeholder">
      <div className="shell-placeholder-mark" aria-hidden="true">
        <Settings size={24} />
      </div>
      <h1>账号设置</h1>
      <p>正在接入账号安全、个人模型与数据管理。</p>
    </main>
  );
}

function AdminPlaceholder() {
  return (
    <main className="shell-placeholder">
      <div className="shell-placeholder-mark" aria-hidden="true">
        <ShieldCheck size={24} />
      </div>
      <h1>管理员后台</h1>
      <p>正在接入模型目录与用户授权。</p>
    </main>
  );
}

export function AppRoutes() {
  return (
    <>
      <OfflineBanner />
      <Routes>
        <Route path="/" element={<HomeRedirect />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/unverified" element={<RequireUnverifiedAccount />} />
        <Route
          path="/workspace"
          element={
            <RequireVerifiedAccount adminOnly={false}>
              <WorkspaceShell />
            </RequireVerifiedAccount>
          }
        >
          <Route index element={<WorkspaceIndex />} />
          <Route path="settings" element={<WorkspaceSettingsPlaceholder />} />
          <Route path=":threadId" element={<ThreadWorkspacePage />}>
            <Route index element={<ConversationWorkspaceRoute />} />
          </Route>
          <Route path="*" element={<Navigate to="/workspace" replace />} />
        </Route>
        <Route
          path="/admin/*"
          element={
            <RequireVerifiedAccount adminOnly>
              <AdminPlaceholder />
            </RequireVerifiedAccount>
          }
        />
        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </>
  );
}
