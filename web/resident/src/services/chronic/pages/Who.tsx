import { Check, ChevronDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { Person } from '../api';

/** 直接复用生活记账（services/ledger/split-store.ts）的 8 组低饱和粉彩头像配色 */
const PASTEL_AVATARS = [
  { bg: '#E7E0F6', fg: '#5B3A9E' },
  { bg: '#FBEFC8', fg: '#8A5A00' },
  { bg: '#E8DCE0', fg: '#623B46' },
  { bg: '#E5E7EB', fg: '#374151' },
  { bg: '#DCEBFA', fg: '#1D4ED8' },
  { bg: '#D6F3E7', fg: '#0F6B46' },
  { bg: '#FCE4D4', fg: '#A83F0E' },
  { bg: '#FADCEB', fg: '#9D225C' },
] as const;

const ROLE_LABEL: Record<Person['kind'], string> = {
  me: '本人档案',
  household: '同住家人',
  authorized: '已授权查看',
};

function pastelOf(name: string) {
  let value = 0;
  for (const c of name) value = (value * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return PASTEL_AVATARS[value % PASTEL_AVATARS.length];
}

/** 1:1 复刻生活记账的叠放粉彩头像玻璃胶囊 + 弹出液态玻璃切换浮层。 */
export function Who({
  people,
  current,
  path,
  avatarOnly = false,
}: {
  people: Person[];
  current: number | undefined;
  path: string;
  avatarOnly?: boolean;
}) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (people.length < 2) return null;

  const active = people.find((p) => (p.me ? current === undefined : current === p.id)) ?? people[0];
  const MAX_STACK = 3;
  const visibleStack = [active, ...people.filter((p) => p.id !== active.id)].slice(0, MAX_STACK);
  const extraCount = Math.max(0, people.length - MAX_STACK);
  const pick = (p: Person) => {
    setOpen(false);
    navigate(p.me ? path : `${path}?p=${p.id}`, { replace: true });
  };

  const activeTone = pastelOf(active.name);

  return (
    <div className={`cr-who-anchor${avatarOnly ? ' is-avatar-only' : ''}`} ref={wrapRef} data-no-drawer>
      {avatarOnly ? (
        <button
          type="button"
          className={`cr-who-av-btn${open ? ' is-open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`当前查看 ${active.me ? '我' : active.name}，点击切换家人`}
          style={{ background: activeTone.bg, color: activeTone.fg }}
          onClick={() => setOpen((v) => !v)}
        >
          <span>{Array.from(active.name)[0] || '我'}</span>
        </button>
      ) : (
        <button
          type="button"
          className={`cr-who-well${open ? ' is-open' : ''}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={`当前查看 ${active.me ? '我' : active.name}，点击切换家人`}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="cr-who-stack" aria-hidden="true">
            {visibleStack.map((p, idx) => {
              const on = p.id === active.id;
              const tone = pastelOf(p.name);
              return (
                <span
                  key={p.id}
                  className={`cr-who-dot${on ? ' is-on' : ''}`}
                  style={{
                    background: tone.bg,
                    color: tone.fg,
                    zIndex: on ? MAX_STACK + 2 : MAX_STACK - idx,
                  }}
                >
                  {Array.from(p.name)[0] || '我'}
                </span>
              );
            })}
            {extraCount > 0 && <span className="cr-who-dot is-more">+{extraCount}</span>}
          </span>
          <span className="cr-who-cur">{active.me ? '我' : active.name}</span>
          <span className="cr-who-toggle" aria-hidden="true">
            {open ? <X size={14} strokeWidth={2.4} /> : <ChevronDown size={14} strokeWidth={2.4} />}
          </span>
        </button>
      )}

      {open && (
        <div className="cr-who-pop" role="listbox" aria-label="切换查看家人">
          <div className="cr-who-pop-head">切换家人</div>
          <div className="cr-who-pop-list">
            {people.map((p) => {
              const on = p.id === active.id;
              const tone = pastelOf(p.name);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={on}
                  className={`cr-who-row${on ? ' is-on' : ''}`}
                  onClick={() => pick(p)}
                >
                  <span className="cr-who-row-av" style={{ background: tone.bg, color: tone.fg }} aria-hidden="true">
                    {Array.from(p.name)[0] || '我'}
                  </span>
                  <span className="cr-who-row-meta">
                    <b>{p.me ? '我' : p.name}</b>
                    <small>{ROLE_LABEL[p.kind]}</small>
                  </span>
                  <span className={`cr-who-row-pill${on ? ' is-on' : ''}`}>
                    {on ? (
                      <>
                        <Check size={12} strokeWidth={2.8} aria-hidden="true" />
                        查看中
                      </>
                    ) : (
                      '切换'
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
