import { ChevronLeft, MoreHorizontal, Plus, ReceiptText, Search, UserPlus, X } from 'lucide-react';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTitle } from '../../components';
import {
  avatarToneAt,
  computeEqualFen,
  computeSharesFen,
  formatFenFixed,
  initialChar,
  modeLabel,
  type SplitPerson,
  type SplitRecord,
  shortDateLabel,
} from './split-store';

/**
 * 1:1 复刻参考图顶部栏：
 * 左侧 #F5F5F5 圆形返回/关闭钮 + 居中粗体标题 + 右侧 #F5F5F5 圆形「...」菜单钮。
 */
export function LedgerHeader({
  title,
  leftIcon = 'back',
  onBack,
  right,
}: {
  title: string;
  leftIcon?: 'back' | 'close';
  onBack?: () => void;
  right?: ReactNode;
}) {
  const navigate = useNavigate();
  useTitle(title);

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/', { replace: true });
  };

  return (
    <header className="sb-header">
      <button
        type="button"
        className="sb-circle-btn"
        aria-label={leftIcon === 'close' ? '关闭' : '返回'}
        onClick={handleBack}
      >
        {leftIcon === 'close' ? <X size={19} strokeWidth={2.2} /> : <ChevronLeft size={21} strokeWidth={2.2} />}
      </button>
      <h1 className="sb-header-title">{title}</h1>
      <div className="sb-header-right">{right ?? <span className="sb-circle-spacer" />}</div>
    </header>
  );
}

export interface GlassMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

/** 延迟卸载的显隐状态（附 24ms 兜底定时器，防止后台/节流标签页挂起 rAF） */
function usePresence(open: boolean, exitMs = 280) {
  const [mounted, setMounted] = useState(open);
  const [shown, setShown] = useState(open);

  useEffect(() => {
    if (open) {
      setMounted(true);
      let done = false;
      const enter = () => {
        if (done) return;
        done = true;
        void document.body.offsetHeight;
        setShown(true);
      };
      let r2 = 0;
      const r1 = requestAnimationFrame(() => {
        r2 = requestAnimationFrame(enter);
      });
      const t = window.setTimeout(enter, 24);
      return () => {
        done = true;
        cancelAnimationFrame(r1);
        cancelAnimationFrame(r2);
        window.clearTimeout(t);
      };
    }
    setShown(false);
    const t = window.setTimeout(() => setMounted(false), exitMs);
    return () => window.clearTimeout(t);
  }, [open, exitMs]);

  return { mounted, shown };
}

/** 自包含悬浮底部面板（不依赖未合并的全局 IosSheet，兼容 origin/main 与本地分支） */
export function LedgerSheet({
  open = true,
  title,
  subtitle,
  onClose,
  busy = false,
  children,
}: {
  open?: boolean;
  title?: ReactNode;
  subtitle?: ReactNode;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const { mounted, shown } = usePresence(open, 280);
  const close = useCallback(() => {
    if (!busy) onClose();
  }, [busy, onClose]);

  useEffect(() => {
    if (!mounted) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mounted, close]);

  if (!mounted || typeof document === 'undefined') return null;
  return createPortal(
    <div className="sb-sheet-portal" data-no-drawer>
      <button
        type="button"
        aria-label="关闭面板"
        tabIndex={-1}
        className={`sb-sheet-dim${shown ? ' on' : ''}`}
        onClick={close}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : '操作面板'}
        className={`sb-sheet${shown ? ' on' : ''}`}
      >
        <div className="sb-sheet-grab" aria-hidden="true" />
        {(title || subtitle) && (
          <div className="sb-sheet-head">
            <div>
              {title && <h3>{title}</h3>}
              {subtitle && <p>{subtitle}</p>}
            </div>
            <button type="button" className="sb-circle-btn sb-sheet-x" aria-label="关闭" onClick={close}>
              <X size={18} strokeWidth={2.2} />
            </button>
          </div>
        )}
        <div className="sb-sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * 1:1 复刻视频 00:08–00:09 右上角液态玻璃悬浮菜单（从「...」按钮弹簧展开/收回）。
 */
export function GlassMoreMenu({ items, ariaLabel = '更多操作' }: { items: GlassMenuItem[]; ariaLabel?: string }) {
  const [open, setOpen] = useState(false);
  const { mounted, shown } = usePresence(open, 240);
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

  return (
    <div className="sb-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`sb-circle-btn${open ? ' is-open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={20} strokeWidth={2.2} />
      </button>
      {mounted && (
        <div className={`sb-glass-menu${shown ? ' is-open' : ''}`} role="menu">
          <div className="sb-pop-inner">
            {items.map((item) => (
              <div key={item.key}>
                {item.dividerBefore && <hr className="sb-menu-div" />}
                <button
                  type="button"
                  role="menuitem"
                  className={`sb-menu-item${item.danger ? ' is-danger' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                >
                  <span className="sb-menu-ic" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** 1:1 复刻视频 00:10 顶部悬浮胶囊提示条（带左侧图标 + 标题副标题 + 右侧橙色撤销钮） */
export function TopBannerToast({
  banner,
  onUndo,
  onDismiss,
}: {
  banner: { id: number; title: string; subtitle: string; badgeChar?: string } | null;
  onUndo?: () => void;
  onDismiss: () => void;
}) {
  useEffect(() => {
    if (!banner) return;
    const t = window.setTimeout(onDismiss, 3800);
    return () => window.clearTimeout(t);
  }, [banner, onDismiss]);

  if (!banner || typeof document === 'undefined') return null;
  return createPortal(
    <div className="sb-top-toast-wrap" role="status" aria-live="polite">
      <div className="sb-top-toast" key={banner.id}>
        <div className="sb-top-toast-av">
          <span>{banner.badgeChar || '我'}</span>
          <i aria-hidden="true" />
        </div>
        <div className="sb-top-toast-tx">
          <b>{banner.title}</b>
          <small>{banner.subtitle}</small>
        </div>
        {onUndo && (
          <button
            type="button"
            className="sb-top-toast-undo"
            onClick={() => {
              onUndo();
              onDismiss();
            }}
          >
            撤销
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** 圆形柔和色头像（无外部图依赖，确保离线/本地稳定美观） */
export function AvatarCircle({
  name,
  toneIdx = 0,
  size = 44,
  className = '',
  emoji,
}: {
  name: string;
  toneIdx?: number;
  size?: number;
  className?: string;
  emoji?: string;
}) {
  const tone = avatarToneAt(toneIdx);
  return (
    <span
      className={`sb-av${className ? ` ${className}` : ''}`}
      style={{
        width: size,
        height: size,
        background: tone.bg,
        color: tone.fg,
        fontSize: emoji ? Math.round(size * 0.48) : Math.round(size * 0.38),
      }}
      aria-hidden="true"
    >
      {emoji ?? initialChar(name)}
    </span>
  );
}

interface SlotEntry {
  person: SplitPerson;
  state: 'enter' | 'idle' | 'leave';
}

interface FlyingAvatar {
  key: number;
  person: SplitPerson;
  x: number;
  y: number;
  dx: number;
  dy: number;
  go: boolean;
}

const AVATAR_EXIT_MS = 280;

/**
 * 1:1 复刻截图 4 & 视频 00:00–00:07：
 * 灰色胶囊槽内叠放头像（增删平滑展开/收缩 + 飞行头像入槽 + 人数滚动跳动 + 白色「+」旋转为「×」
 * + 液态玻璃浮层从「+」圆钮位置弹簧展开/收回）。
 */
export function AvatarStackCard({
  label = '分摊成员',
  people,
  selectedIds,
  lockedIds = ['me'],
  onToggle,
  onAddCustom,
  emptyHint = '输入姓名快速添加',
}: {
  label?: string;
  people: SplitPerson[];
  selectedIds: string[];
  lockedIds?: string[];
  onToggle: (id: string) => void;
  onAddCustom: (name: string) => SplitPerson | null;
  emptyHint?: string;
}) {
  const [open, setOpen] = useState(false);
  const { mounted: popMounted, shown: popShown } = usePresence(open, 280);
  const [query, setQuery] = useState('');
  const [popOriginX, setPopOriginX] = useState(120);
  const [flying, setFlying] = useState<FlyingAvatar[]>([]);
  const [bumping, setBumping] = useState(false);

  const wrapRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const addBtnRef = useRef<HTMLButtonElement>(null);
  const rowAvRefs = useRef(new Map<string, HTMLSpanElement>());
  const prevCountRef = useRef(selectedIds.length);
  const countDirRef = useRef(0);
  const exitTimersRef = useRef(new Map<string, number>());

  const selectedPeople = selectedIds
    .map((id) => people.find((p) => p.id === id))
    .filter((p): p is SplitPerson => Boolean(p));

  const visiblePeople = selectedPeople.slice(0, 6);
  const [slots, setSlots] = useState<SlotEntry[]>(() => visiblePeople.map((person) => ({ person, state: 'idle' })));

  // 同步人数增删方向与「+」按钮微弹
  if (selectedPeople.length !== prevCountRef.current) {
    countDirRef.current = selectedPeople.length > prevCountRef.current ? 1 : -1;
    prevCountRef.current = selectedPeople.length;
  }

  // 同步头像槽的进入 / 退场状态（延迟卸载保证收缩动画完整播完）
  const visibleIdsKey = visiblePeople.map((p) => p.id).join(',');
  useEffect(() => {
    const nextIds = visibleIdsKey ? visibleIdsKey.split(',') : [];
    const nextSet = new Set(nextIds);
    const byId = new Map(people.map((p) => [p.id, p]));
    let addedAny = false;
    let removedAny = false;

    setSlots((prev) => {
      const prevMap = new Map(prev.map((s) => [s.person.id, s]));
      const merged: SlotEntry[] = [];

      // 保留现有顺序：仍在列表的取消退场，移除的标记为 leave
      for (const s of prev) {
        const id = s.person.id;
        if (nextSet.has(id)) {
          const timer = exitTimersRef.current.get(id);
          if (timer) {
            window.clearTimeout(timer);
            exitTimersRef.current.delete(id);
          }
          merged.push({ person: byId.get(id) ?? s.person, state: s.state === 'leave' ? 'enter' : s.state });
        } else {
          if (s.state !== 'leave') {
            removedAny = true;
            const timer = window.setTimeout(() => {
              exitTimersRef.current.delete(id);
              setSlots((cur) => cur.filter((x) => !(x.person.id === id && x.state === 'leave')));
            }, AVATAR_EXIT_MS);
            exitTimersRef.current.set(id, timer);
          }
          merged.push({ ...s, state: 'leave' });
        }
      }

      // 追加新增头像（先以 enter 态渲染 0 宽，再下一帧弹开）
      for (const id of nextIds) {
        if (!prevMap.has(id)) {
          const person = byId.get(id);
          if (person) {
            addedAny = true;
            merged.push({ person, state: 'enter' });
          }
        }
      }
      return merged;
    });

    let bumpTimer: number | undefined;
    if (addedAny || removedAny) {
      setBumping(true);
      bumpTimer = window.setTimeout(() => setBumping(false), 360);
    }

    let r2 = 0;
    const promote = () => {
      setSlots((cur) =>
        cur.some((s) => s.state === 'enter')
          ? cur.map((s) => (s.state === 'enter' ? { ...s, state: 'idle' } : s))
          : cur,
      );
    };
    const r1 = requestAnimationFrame(() => {
      r2 = requestAnimationFrame(promote);
    });
    const t = window.setTimeout(promote, 28);
    return () => {
      cancelAnimationFrame(r1);
      cancelAnimationFrame(r2);
      window.clearTimeout(t);
      if (bumpTimer) window.clearTimeout(bumpTimer);
    };
  }, [visibleIdsKey, people]);

  useEffect(() => {
    const timers = exitTimersRef.current;
    return () => {
      for (const t of timers.values()) window.clearTimeout(t);
      timers.clear();
    };
  }, []);

  // 打开浮层时，将变换原点精确锚定在「+」圆钮中心
  const updateOrigin = useCallback(() => {
    const anchor = anchorRef.current;
    const btn = addBtnRef.current;
    if (!anchor || !btn) return;
    const ar = anchor.getBoundingClientRect();
    const br = btn.getBoundingClientRect();
    setPopOriginX(Math.round(br.left - ar.left + br.width / 2));
  }, []);

  useEffect(() => {
    if (!open) return;
    updateOrigin();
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
  }, [open, updateOrigin]);

  const launchFlyAvatar = (person: SplitPerson) => {
    const srcEl = rowAvRefs.current.get(person.id);
    const dstEl = addBtnRef.current;
    if (!srcEl || !dstEl) return;
    const sr = srcEl.getBoundingClientRect();
    const dr = dstEl.getBoundingClientRect();
    const key = Date.now() + Math.random();
    const dx = dr.left - sr.left;
    const dy = dr.top - sr.top;
    setFlying((prev) => [...prev, { key, person, x: sr.left, y: sr.top, dx, dy, go: false }]);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setFlying((prev) => prev.map((f) => (f.key === key ? { ...f, go: true } : f)));
      });
    });
    window.setTimeout(() => {
      setFlying((prev) => prev.filter((f) => f.key !== key));
    }, 400);
  };

  const handleTogglePerson = (person: SplitPerson) => {
    const willAdd = !selectedIds.includes(person.id);
    if (willAdd) {
      launchFlyAvatar(person);
    }
    onToggle(person.id);
    window.setTimeout(updateOrigin, 60);
  };

  const q = query.trim().toLowerCase();
  const filtered = people.filter(
    (p) => !lockedIds.includes(p.id) && (!q || p.name.toLowerCase().includes(q) || p.handle.toLowerCase().includes(q)),
  );
  const exactExists = q && people.some((p) => p.name.toLowerCase() === q);

  const handleCreate = () => {
    const created = onAddCustom(query);
    if (created) {
      if (!selectedIds.includes(created.id)) onToggle(created.id);
      setQuery('');
      window.setTimeout(updateOrigin, 60);
    }
  };

  return (
    <section className="sb-card sb-members-card" ref={wrapRef} aria-label={label}>
      <div className="sb-card-head">
        <h2>{label}</h2>
        <span
          key={selectedPeople.length}
          className={`sb-muted sb-count-tick${countDirRef.current < 0 ? ' is-down' : countDirRef.current > 0 ? ' is-up' : ''}`}
        >
          {selectedPeople.length}人
        </span>
      </div>
      <div className="sb-stack-anchor" ref={anchorRef}>
        <div className="sb-av-well">
          {slots.map((slot, idx) => (
            <span
              key={slot.person.id}
              className={`sb-av-slot${idx === 0 ? ' is-first' : ''}${slot.state === 'enter' ? ' is-enter' : ''}${slot.state === 'leave' ? ' is-leave' : ''}`}
            >
              <AvatarCircle name={slot.person.name} toneIdx={slot.person.toneIdx} size={42} className="sb-av-ring" />
            </span>
          ))}
          {selectedPeople.length > 6 && (
            <span className="sb-av-slot">
              <span className="sb-av sb-av-ring sb-av-more" aria-hidden="true">
                +{selectedPeople.length - 6}
              </span>
            </span>
          )}
          <button
            ref={addBtnRef}
            type="button"
            className={`sb-av-add${open ? ' is-open' : ''}${bumping ? ' is-bump' : ''}`}
            aria-label={open ? '收起成员选择' : '添加成员'}
            aria-expanded={open}
            onClick={() => {
              updateOrigin();
              setOpen((v) => !v);
            }}
          >
            <Plus size={20} strokeWidth={2.2} />
          </button>
        </div>

        {popMounted && (
          <div
            className={`sb-people-popover${popShown ? ' is-open' : ''}`}
            role="dialog"
            aria-label="添加成员"
            style={{ '--pop-ox': `${popOriginX}px` } as CSSProperties}
          >
            <div className="sb-pop-inner">
              <div className="sb-pop-title">添加成员</div>
              <label className="sb-pop-search">
                <Search size={15} aria-hidden="true" />
                <input
                  type="text"
                  value={query}
                  placeholder="搜索或输入成员姓名"
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && query.trim() && !exactExists) {
                      e.preventDefault();
                      handleCreate();
                    }
                  }}
                />
              </label>
              <div className="sb-pop-list">
                {filtered.map((p) => {
                  const active = selectedIds.includes(p.id);
                  return (
                    <div key={p.id} className="sb-pop-row">
                      <span
                        className="sb-pop-av-wrap"
                        ref={(el) => {
                          if (el) rowAvRefs.current.set(p.id, el);
                          else rowAvRefs.current.delete(p.id);
                        }}
                      >
                        <AvatarCircle name={p.name} toneIdx={p.toneIdx} size={38} />
                      </span>
                      <div className="sb-pop-meta">
                        <b>{p.name}</b>
                        <small>{p.handle}</small>
                      </div>
                      <button
                        type="button"
                        className={`sb-pop-btn${active ? ' is-remove' : ''}`}
                        onClick={() => handleTogglePerson(p)}
                      >
                        <span key={active ? 'rm' : 'add'} className="sb-pop-btn-tx">
                          {active ? '移除' : '添加'}
                        </span>
                      </button>
                    </div>
                  );
                })}
                {q && !exactExists && (
                  <button type="button" className="sb-pop-create" onClick={handleCreate}>
                    <UserPlus size={16} aria-hidden="true" />
                    <span>添加「{query.trim()}」</span>
                  </button>
                )}
                {!q && filtered.length === 0 && <p className="sb-pop-empty">{emptyHint}</p>}
              </div>
            </div>
          </div>
        )}
      </div>

      {typeof document !== 'undefined' &&
        flying.length > 0 &&
        createPortal(
          flying.map((f) => (
            <span
              key={f.key}
              className={`sb-fly-av${f.go ? ' is-go' : ''}`}
              style={
                {
                  left: f.x,
                  top: f.y,
                  '--fly-dx': `${f.dx}px`,
                  '--fly-dy': `${f.dy}px`,
                } as CSSProperties
              }
              aria-hidden="true"
            >
              <AvatarCircle name={f.person.name} toneIdx={f.person.toneIdx} size={40} className="sb-av-ring" />
            </span>
          )),
          document.body,
        )}
    </section>
  );
}

/** 1:1 复刻截图 3 & 4 的三段滑动胶囊控制器 */
export function SlidingSeg<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  const idx = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const pct = 100 / Math.max(1, options.length);

  return (
    <div className="sb-seg" role="tablist" aria-label={ariaLabel}>
      <span
        className="sb-seg-pill"
        aria-hidden="true"
        style={{
          width: `calc(${pct}% - 5.33px)`,
          transform: `translateX(calc(${idx * 100}% + ${idx * 4}px))`,
        }}
      />
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={`sb-seg-btn${active ? ' on' : ''}`}
            onClick={() => onChange(opt.value)}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export interface BarSegment {
  key: string;
  label: string;
  value: number;
  color: string;
}

/** 1:1 复刻截图 3 & 视频 00:12–00:18 的分段圆角彩色比例条卡片 */
export function ProportionBarCard({
  leftLabel,
  rightValue,
  rightTone = 'default',
  segments,
  total,
}: {
  leftLabel: string;
  rightValue: string;
  rightTone?: 'default' | 'accent' | 'ok';
  segments: BarSegment[];
  total: number;
}) {
  const sum = segments.reduce((a, b) => a + Math.max(0, b.value), 0);
  const denom = Math.max(total, sum, 1);
  const remain = Math.max(0, denom - sum);

  return (
    <section className="sb-card sb-bar-card">
      <div className="sb-bar-head">
        <span className="sb-muted">{leftLabel}</span>
        <b className={`sb-bar-val${rightTone !== 'default' ? ` is-${rightTone}` : ''}`}>{rightValue}</b>
      </div>
      <div className="sb-bar-track" aria-hidden="true">
        {segments.map((seg) => {
          const w = (Math.max(0, seg.value) / denom) * 100;
          if (w <= 0.1) return null;
          return <span key={seg.key} className="sb-bar-seg" style={{ width: `${w}%`, background: seg.color }} />;
        })}
        {remain > 0.1 && <span className="sb-bar-seg is-remain" style={{ width: `${(remain / denom) * 100}%` }} />}
      </div>
      <div className="sb-bar-legend">
        {segments.map((seg) => (
          <span key={seg.key} className="sb-legend-item">
            <i style={{ background: seg.color }} aria-hidden="true" />
            {seg.label}
          </span>
        ))}
      </div>
    </section>
  );
}

/**
 * 1:1 复刻截图 2「Split request」收款单视图（供 Detail 与 SplitBill 复用）。
 */
export function SplitRequestCard({
  record,
  people,
  onTogglePaid,
}: {
  record: SplitRecord;
  people: SplitPerson[];
  onTogglePaid?: (personId: string) => void;
}) {
  const payer = people.find((p) => p.id === record.payerId) ?? people[0];
  const members = record.memberIds
    .map((id) => people.find((p) => p.id === id))
    .filter((p): p is SplitPerson => Boolean(p));

  const perPersonFen =
    record.mode === 'equal'
      ? computeEqualFen(record.totalFen, record.memberIds)
      : record.mode === 'shares'
        ? computeSharesFen(record.totalFen, record.memberIds, record.shares).map
        : record.amountsFen;

  const focusPerson = members.find((m) => m.id === 'me') ?? members[0];
  const myShareFen = focusPerson ? (perPersonFen[focusPerson.id] ?? 0) : 0;
  const settledMembers = members.filter((m) => record.paidIds.includes(m.id));
  const settledNames =
    settledMembers.length === 0
      ? '暂无人标记已结清'
      : settledMembers.length <= 2
        ? `${settledMembers.map((m) => m.name).join('和')}已结清`
        : `${settledMembers
            .slice(0, 2)
            .map((m) => m.name)
            .join('、')}等 ${settledMembers.length} 人已结清`;

  return (
    <div className="sb-req-wrap">
      <div className="sb-req-hero">
        <div className="sb-req-av-box">
          <AvatarCircle name={payer?.name ?? '我'} toneIdx={payer?.toneIdx ?? 0} size={74} />
          <span className="sb-req-badge" aria-hidden="true">
            <ReceiptText size={14} strokeWidth={2.3} />
          </span>
        </div>
        <p className="sb-req-by">{payer?.name ?? '我'} 发起了分账</p>
        <div className="sb-req-amount">
          <i>¥</i>
          <b>{formatFenFixed(myShareFen)}</b>
        </div>
        <p className="sb-req-sub">{record.title}</p>
        <p className="sb-req-orange">
          {members.length}人{modeLabel(record.mode)} · {shortDateLabel(record.date)}
        </p>
      </div>

      <section className="sb-card sb-kv-card">
        <div className="sb-kv-row">
          <span>账单总额</span>
          <b>¥{formatFenFixed(record.totalFen)}</b>
        </div>
        <div className="sb-kv-row">
          <span>分摊方式</span>
          <b>
            {members.length} 人 · {modeLabel(record.mode)}
          </b>
        </div>
        <div className="sb-kv-row">
          <span>备注</span>
          <b>{record.note || '无'}</b>
        </div>
        <div className="sb-kv-div" />
        <div className="sb-kv-row">
          <span>你的应付</span>
          <b>¥{formatFenFixed(myShareFen)}</b>
        </div>
        <div className="sb-kv-paid">
          <div className="sb-mini-stack">
            {(settledMembers.length ? settledMembers : members.slice(0, 2)).slice(0, 3).map((m) => (
              <AvatarCircle key={m.id} name={m.name} toneIdx={m.toneIdx} size={26} className="sb-mini-ring" />
            ))}
          </div>
          <span>{settledNames}</span>
        </div>
      </section>

      {onTogglePaid && (
        <section className="sb-req-list" aria-label="成员结清状态">
          {members.map((m) => {
            const paid = record.paidIds.includes(m.id);
            const fen = perPersonFen[m.id] ?? 0;
            return (
              <div key={m.id} className="sb-person-row">
                <AvatarCircle name={m.name} toneIdx={m.toneIdx} size={42} />
                <div className="sb-person-meta">
                  <b>{m.name}</b>
                  <small>{m.id === record.payerId ? '垫付人' : m.handle}</small>
                </div>
                <button
                  type="button"
                  className={`sb-status-pill${paid ? ' is-paid' : ''}`}
                  onClick={() => onTogglePaid(m.id)}
                >
                  {paid ? '已结清' : '待付款'}
                </button>
                <span className={`sb-amt-plain${paid ? ' is-muted' : ''}`}>¥{formatFenFixed(fen)}</span>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
