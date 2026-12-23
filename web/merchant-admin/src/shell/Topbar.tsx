import { ChevronRight, LogOut, Smartphone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import './user.css';

/**
 * 顶栏：左边是当前位置（菜单分组 › 页面），右上角是商户账号。
 * 账号菜单里可回手机端，也可以退出登录。
 */
export default function Topbar({
  crumbs,
  name,
  roleName,
  merchantName,
  onLogout,
}: {
  crumbs: string[];
  name: string;
  roleName: string;
  merchantName: string;
  onLogout: () => void;
}) {
  return (
    <header className="topbar">
      <nav className="crumbs" aria-label="当前位置">
        {crumbs.map((c, i) => (
          <span key={c} className={i === crumbs.length - 1 ? 'here' : ''}>
            {i > 0 && <ChevronRight size={14} aria-hidden />}
            {c}
          </span>
        ))}
      </nav>
      <UserMenu name={name} roleName={roleName} merchantName={merchantName} onLogout={onLogout} />
    </header>
  );
}

function UserMenu({
  name,
  roleName,
  merchantName,
  onLogout,
}: {
  name: string;
  roleName: string;
  merchantName: string;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  return (
    <div className="user-menu" ref={box}>
      <button
        className="avatar user-btn"
        title={`${name} · ${roleName}`}
        aria-label="账号菜单"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {name.slice(-1)}
      </button>
      {open && (
        <div className="user-pop" role="menu">
          <div className="user-pop-me">
            <strong>
              {name} · {roleName}
            </strong>
            <small>{merchantName}</small>
          </div>
          <a role="menuitem" className="user-pop-link" href="/m/">
            <Smartphone size={15} />
            回商户手机端
          </a>
          <button role="menuitem" onClick={onLogout}>
            <LogOut size={15} />
            退出登录
          </button>
        </div>
      )}
    </div>
  );
}
