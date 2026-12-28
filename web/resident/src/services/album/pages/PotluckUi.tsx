import { ChevronLeft, Images, MoreHorizontal } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useTitle } from '../../../components';
import './potluck.css';

/** 统一 AI 相册子页顶栏：左 40×40 磨砂圆钮返回 + 居中粗标题 + 右侧操作槽（对齐相册集） */
export function AlbumHeader({
  title,
  right,
  fallback = '/s/album/',
}: {
  title: string;
  right?: ReactNode;
  fallback?: string;
}) {
  const navigate = useNavigate();
  useTitle(title);
  const back = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate(fallback, { replace: true });
  };
  return (
    <header className="pa-header pa-sub-header">
      <div className="pa-header-left">
        <button type="button" className="pa-glass-btn" aria-label="返回" onClick={back}>
          <ChevronLeft size={21} strokeWidth={2.2} />
        </button>
      </div>
      <h1 className="pa-title">{title}</h1>
      <div className="pa-header-right">{right ?? <span className="pa-sub-spacer" />}</div>
    </header>
  );
}

const AVATAR_TONES = [
  { bg: '#FFE4E6', fg: '#BE123C' },
  { bg: '#DBEAFE', fg: '#1D4ED8' },
  { bg: '#FEF3C7', fg: '#B45309' },
  { bg: '#DCFCE7', fg: '#15803D' },
  { bg: '#F3E8FF', fg: '#7E22CE' },
  { bg: '#FFEDD5', fg: '#C2410C' },
] as const;

export function avatarTone(name: string) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_TONES[Math.abs(h) % AVATAR_TONES.length];
}

export function MemberAvatarStack({ members, size = 28 }: { members: string[]; size?: number }) {
  if (!members.length) return null;
  const shown = members.slice(0, 3);
  const extra = members.length - shown.length;
  return (
    <span className="pa-av-stack" title={`成员：${members.join('、')}`} aria-hidden="true">
      {shown.map((name) => {
        const tone = avatarTone(name);
        return (
          <span
            key={name}
            className="pa-av"
            style={{
              width: size,
              height: size,
              background: tone.bg,
              color: tone.fg,
              fontSize: Math.round(size * 0.44),
            }}
          >
            {name.slice(0, 1)}
          </span>
        );
      })}
      {extra > 0 && (
        <span className="pa-av pa-av-extra" style={{ height: size, minWidth: size }}>
          +{extra}
        </span>
      )}
    </span>
  );
}

/** 1:1 复刻视频三图扇形堆叠相册封面（点击/按压弹簧展开） */
export function FannedStack({ thumbs }: { thumbs: string[] }) {
  const center = thumbs[0];
  const left = thumbs[1];
  const right = thumbs[2];
  return (
    <div className="pa-fan" aria-hidden="true">
      <span className="pa-fan-card is-left">
        {left ? <img src={left} alt="" loading="lazy" decoding="async" /> : <i className="pa-fan-ph is-a" />}
      </span>
      <span className="pa-fan-card is-right">
        {right ? <img src={right} alt="" loading="lazy" decoding="async" /> : <i className="pa-fan-ph is-b" />}
      </span>
      <span className="pa-fan-card is-center">
        {center ? (
          <img src={center} alt="" loading="lazy" decoding="async" />
        ) : (
          <i className="pa-fan-ph is-c">
            <Images size={26} strokeWidth={1.6} />
          </i>
        )}
      </span>
    </div>
  );
}

export interface AlbumMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  danger?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

function usePresence(open: boolean, exitMs = 240) {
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

/** 液态玻璃右上角悬浮菜单（Portal 顶层渲染对齐生活记账高透虹彩毛玻璃，支持浅色/暗黑 OLED 两种主题） */
export function AlbumGlassMenu({
  items,
  dark = false,
  ariaLabel = '更多操作',
}: {
  items: AlbumMenuItem[];
  dark?: boolean;
  ariaLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const { mounted, shown } = usePresence(open, 240);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; right: number }>({ top: 64, right: 16 });

  const updatePos = useCallback(() => {
    const r = btnRef.current?.getBoundingClientRect();
    if (!r) return;
    setPos({
      top: Math.round(r.bottom + 10),
      right: Math.max(12, Math.round(window.innerWidth - r.right)),
    });
  }, []);

  useEffect(() => {
    if (!open) return;
    updatePos();
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!btnRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', updatePos);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', updatePos);
    };
  }, [open, updatePos]);

  return (
    <div className="pa-menu-wrap">
      <button
        ref={btnRef}
        type="button"
        className={`${dark ? 'pa-dark-btn' : 'pa-glass-btn'}${open ? ' is-open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => {
          updatePos();
          setOpen((v) => !v);
        }}
      >
        <MoreHorizontal size={20} strokeWidth={2.2} />
      </button>
      {mounted &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={menuRef}
            className={`pa-glass-menu${dark ? ' is-dark' : ''}${shown ? ' is-open' : ''}`}
            role="menu"
            style={{ position: 'fixed', top: pos.top, right: pos.right, zIndex: 260 }}
          >
            <div className="pa-menu-inner">
              {items.map((item) => (
                <div key={item.key}>
                  {item.dividerBefore && <hr className="pa-menu-div" />}
                  <button
                    type="button"
                    role="menuitem"
                    className={`pa-menu-item${item.danger ? ' is-danger' : ''}`}
                    onClick={() => {
                      setOpen(false);
                      item.onClick();
                    }}
                  >
                    <span className="pa-menu-ic" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span>{item.label}</span>
                  </button>
                </div>
              ))}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
