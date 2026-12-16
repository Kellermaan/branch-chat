import { Link } from 'react-router-dom';
import { ArrowLeft, Database, KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { useOnlineStatus } from '../../lib/hooks';
import { useAuth } from '../auth/AuthProvider';
import { AccountMenu } from '../threads/AccountMenu';
import { AccountSecuritySection } from './AccountSecuritySection';
import { DataPrivacySection } from './DataPrivacySection';
import { DeleteAccountSection } from './DeleteAccountSection';
import { ModelPreferencesSection } from './ModelPreferencesSection';
import './settings.css';

export function SettingsPage({ onlineOverride }: { onlineOverride?: boolean }) {
  const detectedOnline = useOnlineStatus();
  const online = onlineOverride ?? detectedOnline;
  const { user } = useAuth();

  if (!user) {
    return null;
  }

  return (
    <div className="settings-page">
      <header className="settings-topbar">
        <div className="settings-topbar-title">
          <Link to="/workspace" className="settings-back-button" aria-label="返回会话工作区" title="返回会话工作区">
            <ArrowLeft size={17} aria-hidden="true" />
          </Link>
          <div>
            <h1>账号设置</h1>
            <p>{user.email}</p>
          </div>
        </div>
        <AccountMenu />
      </header>

      <div className="settings-scroll">
        <div className="settings-layout">
          <nav className="settings-nav" aria-label="设置导航">
            <a href="#account-security"><ShieldCheck size={16} aria-hidden="true" /> 账号与安全</a>
            <a href="#model-settings-title"><KeyRound size={16} aria-hidden="true" /> 模型与默认设置</a>
            <a href="#data-privacy"><Database size={16} aria-hidden="true" /> 数据与隐私</a>
            <a href="#delete-account" className="settings-nav-danger"><Trash2 size={16} aria-hidden="true" /> 删除账号</a>
          </nav>

          <main className="settings-sections">
            <AccountSecuritySection user={user} online={online} />
            <ModelPreferencesSection online={online} />
            <DataPrivacySection online={online} />
            <DeleteAccountSection user={user} online={online} />
          </main>
        </div>
      </div>
    </div>
  );
}
