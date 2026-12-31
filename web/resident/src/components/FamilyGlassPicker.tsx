import { Check, ChevronDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import './family-glass.css';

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

function pastelOf(name: string) {
  let value = 0;
  for (const c of name) value = (value * 31 + (c.codePointAt(0) ?? 0)) >>> 0;
  return PASTEL_AVATARS[value % PASTEL_AVATARS.length];
}

export interface FamilyOption {
  id: number;
  name: string;
  label: string;
  subtitle: string;
  active: boolean;
  muted?: boolean;
}

/** 共享家人切换器：叠放低饱和粉彩头像玻璃胶囊 + 点击弹出 iOS 26 液态玻璃浮层（零纯黑）。 */
export function FamilyGlassPicker({
  items,
  onSelect,
  title = '切换家人',
}: {
  items: FamilyOption[];
  onSelect: (id: number) => void;
  title?: string;
}) {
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

  if (items.length < 2) return null;
  const active = items.find((i) => i.active) ?? items[0];
  // 胶囊内最多叠放 3 个头像（始终包含当前查看人），超出用紧凑 +N 徽标收拢，避免撑爆屏幕宽度
  const MAX_STACK = 3;
  const others = items.filter((i) => i.id !== active.id);
  const visibleStack = [active, ...others].slice(0, MAX_STACK);
  const extraCount = Math.max(0, items.length - MAX_STACK);

  return (
    <div className="fgp-anchor" ref={wrapRef} data-no-drawer>
      <button
        type="button"
        className="fgp-well"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`当前查看 ${active.label}，点击${title}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="fgp-stack" aria-hidden="true">
          {visibleStack.map((p, idx) => {
            const tone = pastelOf(p.name);
            return (
              <span
                key={p.id}
                className={`fgp-dot${p.active ? ' is-on' : ''}${p.muted ? ' is-off' : ''}`}
                style={{
                  background: tone.bg,
                  color: tone.fg,
                  zIndex: p.active ? MAX_STACK + 2 : MAX_STACK - idx,
                }}
              >
                {Array.from(p.name)[0] || '我'}
              </span>
            );
          })}
          {extraCount > 0 && <span className="fgp-dot is-more">+{extraCount}</span>}
        </span>
        <span className="fgp-cur">{active.label}</span>
        <span className="fgp-toggle" aria-hidden="true">
          {open ? <X size={14} strokeWidth={2.4} /> : <ChevronDown size={14} strokeWidth={2.4} />}
        </span>
      </button>

      {open && (
        <div className="fgp-pop" role="listbox" aria-label={title}>
          <div className="fgp-pop-head">{title}</div>
          <div className="fgp-pop-list">
            {items.map((p) => {
              const tone = pastelOf(p.name);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="option"
                  aria-selected={p.active}
                  className={`fgp-row${p.muted ? ' is-off' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    onSelect(p.id);
                  }}
                >
                  <span className="fgp-row-av" style={{ background: tone.bg, color: tone.fg }} aria-hidden="true">
                    {Array.from(p.name)[0] || '我'}
                  </span>
                  <span className="fgp-row-meta">
                    <b>{p.label}</b>
                    <small>{p.subtitle}</small>
                  </span>
                  <span className={`fgp-row-pill${p.active ? ' is-on' : ''}`}>
                    {p.active ? (
                      <>
                        <Check size={12} strokeWidth={2.8} aria-hidden="true" />
                        查看中
                      </>
                    ) : p.muted ? (
                      '未开启'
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
