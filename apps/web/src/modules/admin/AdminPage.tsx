import { ShieldCheck } from 'lucide-react';
import { useOnlineStatus } from '../../lib/hooks';
import { useAuth } from '../auth/AuthProvider';
import { AccountMenu } from '../threads/AccountMenu';
import { AdminAuditLog } from './AdminAuditLog';
import { AdminModelCatalog } from './AdminModelCatalog';
import './admin.css';
import './admin-page.css';

export function AdminPage({ onlineOverride }: { onlineOverride?: boolean }) {
  const detectedOnline = useOnlineStatus();
  const online = onlineOverride ?? detectedOnline;
  const { user } = useAuth();

  if (!user) {
    return null;
  }

  return (
    <div className="admin-page">
      <header className="admin-topbar">
        <div className="admin-topbar-title">
          <span className="admin-topbar-mark" aria-hidden="true"><ShieldCheck size={18} /></span>
          <div>
            <h1>管理员后台</h1>
            <p>模型目录与开放范围管理</p>
          </div>
        </div>
        <AccountMenu />
      </header>
      <main className="admin-scroll">
        <div className="admin-content">
          <AdminModelCatalog online={online} />
          <AdminAuditLog online={online} />
        </div>
      </main>
    </div>
  );
}
