import { ChevronRight, KeyRound, LogOut, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

/**
 * 顶栏：左边是当前位置（菜单分组 › 页面），右上角是 AI 助手按钮和头像。
 * 头像点开是账号菜单（修改密码、退出登录），原来在左下角。
 */
export default function Topbar({
  crumbs,
  name,
  roleName,
  aiOpen,
  onToggleAi,
  onChangePassword,
  onLogout,
}: {
  crumbs: string[];
  name: string;
  roleName: string;
  aiOpen: boolean;
  onToggleAi?: () => void;
  onChangePassword: () => void;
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
      {onToggleAi && (
        <button
          className={`ai-btn${aiOpen ? ' on' : ''}`}
          aria-expanded={aiOpen}
          aria-controls="ai-drawer"
          onClick={onToggleAi}
        >
          <Sparkles size={15} />
          AI 助手
        </button>
      )}
      <UserMenu name={name} roleName={roleName} onChangePassword={onChangePassword} onLogout={onLogout} />
    </header>
  );
}

function UserMenu({
  name,
  roleName,
  onChangePassword,
  onLogout,
}: {
  name: string;
  roleName: string;
  onChangePassword: () => void;
  onLogout: () => void;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  // 点菜单外面或按 Esc 收起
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

  const pick = (fn: () => void) => () => {
    setOpen(false);
    fn();
  };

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
            <strong>{name}</strong>
            <small>{roleName}</small>
          </div>
          <button role="menuitem" onClick={pick(onChangePassword)}>
            <KeyRound size={15} />
            修改密码
          </button>
          <button role="menuitem" onClick={pick(onLogout)}>
            <LogOut size={15} />
            退出登录
          </button>
        </div>
      )}
    </div>
  );
}
