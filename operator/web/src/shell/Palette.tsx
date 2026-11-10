import { Bot, CornerDownLeft, FileText, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import type { AgentRow } from '../api/types';
import type { MenuNode } from '../nav';
import { useSession } from '../session';

/** Ctrl K：搜页面和智能体，回车跳转。 */
export default function Palette({ menu, onClose }: { menu: MenuNode[]; onClose: () => void }) {
  const navigate = useNavigate();
  const { me } = useSession();
  const [q, setQ] = useState('');
  const [agents, setAgents] = useState<AgentRow[]>([]);
  const [idx, setIdx] = useState(0);
  useEffect(() => {
    if (me.modules.includes('agents')) api<AgentRow[]>('/api/agents').then(setAgents, () => {});
  }, [me.modules]);
  const items = useMemo(() => {
    const pages = menu.flatMap((m) =>
      m.children
        ? m.children.map((c) => ({ key: c.path, label: `${m.label} / ${c.label}`, to: c.path, page: true }))
        : [{ key: m.key, label: m.label, to: m.path ?? '/', page: true }],
    );
    const ag = agents.map((a) => ({
      key: `a${a.id}`,
      label: `${a.name}（${a.status_name}）`,
      to: `/agents/${a.id}`,
      page: false,
    }));
    const all = [...pages, ...ag];
    const k = q.trim();
    return (k ? all.filter((i) => i.label.includes(k)) : all).slice(0, 12);
  }, [menu, agents, q]);
  const go = (to: string) => {
    navigate(to);
    onClose();
  };
  return createPortal(
    // biome-ignore lint/a11y/noStaticElementInteractions: 点遮罩关闭，键盘用 Esc
    <div className="mask" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette" role="dialog" aria-label="搜索">
        <div className="palette-input">
          <Search size={18} />
          <input
            autoFocus
            placeholder="搜索页面、智能体"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose();
              if (e.key === 'ArrowDown') setIdx((i) => Math.min(items.length - 1, i + 1));
              if (e.key === 'ArrowUp') setIdx((i) => Math.max(0, i - 1));
              if (e.key === 'Enter' && items[idx]) go(items[idx].to);
            }}
          />
        </div>
        <div className="palette-list">
          {items.length === 0 && <div className="empty">没有匹配的页面或智能体</div>}
          {items.map((it, i) => (
            <button
              key={it.key}
              className={i === idx ? 'on' : ''}
              onMouseEnter={() => setIdx(i)}
              onClick={() => go(it.to)}
            >
              {it.page ? <FileText size={16} /> : <Bot size={16} />}
              {it.label}
              {i === idx && (
                <span className="k">
                  <CornerDownLeft size={13} />
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
