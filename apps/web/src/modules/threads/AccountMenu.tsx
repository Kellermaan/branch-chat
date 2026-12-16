import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ChevronDown, LogOut, Settings, ShieldCheck } from 'lucide-react';
import { useAuth } from '../auth/AuthProvider';

export function AccountMenu() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (!user) {
    return null;
  }

  const destination =
    user.role === 'admin'
      ? { to: '/admin', label: '管理员后台', Icon: ShieldCheck }
      : { to: '/workspace/settings', label: '账号设置', Icon: Settings };

  async function handleLogout() {
    setOpen(false);
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="account-menu" ref={rootRef}>
      <button
        type="button"
        className="account-menu-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        <span className="account-avatar" aria-hidden="true">{user.email.slice(0, 1).toUpperCase()}</span>
        <span className="account-email">{user.email}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open ? (
        <div className="account-menu-popover" role="menu" aria-label="账号菜单">
          <div className="account-menu-identity">
            <span className="account-avatar" aria-hidden="true">{user.email.slice(0, 1).toUpperCase()}</span>
            <div>
              <strong>{user.email}</strong>
              <span>{user.role === 'admin' ? '管理员' : '个人账号'}</span>
            </div>
          </div>
          <Link className="account-menu-item" to={destination.to} role="menuitem" onClick={() => setOpen(false)}>
            <destination.Icon size={15} aria-hidden="true" /> {destination.label}
          </Link>
          <button type="button" className="account-menu-item" role="menuitem" onClick={() => void handleLogout()}>
            <LogOut size={15} aria-hidden="true" /> 退出登录
          </button>
        </div>
      ) : null}
    </div>
  );
}
