import { Activity, ChevronLeft, Droplet, HeartPulse, MoreHorizontal, Scale } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTitle } from '../../components';
import type { Kind } from '../chronic/api';

/** 延迟卸载的显隐状态（附 24ms 兜底定时器，防止后台标签页挂起 rAF） */
export function usePresence(open: boolean, exitMs = 240) {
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

/** 列表/卡片进场交错延迟 */
export const stagger = (i: number) => ({ '--i': i }) as CSSProperties;

/** 对齐生活记账 / 智能菜谱顶部栏：左 42×42 磨砂圆钮 + 居中粗体标题 + 右侧操作槽 */
export function ArchiveHeader({ title, onBack, right }: { title: string; onBack?: () => void; right?: ReactNode }) {
  const navigate = useNavigate();
  const headerRef = useRef<HTMLElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useTitle(title);

  useEffect(() => {
    const scroller = headerRef.current?.parentElement?.querySelector<HTMLElement>('.ha-scroll, .r-scroll');
    if (!scroller) return;
    const onScroll = () => setScrolled(scroller.scrollTop > 8);
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, []);

  const scrollToTop = () => {
    const scroller = headerRef.current?.parentElement?.querySelector<HTMLElement>('.ha-scroll, .r-scroll');
    scroller?.scrollTo({
      top: 0,
      behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
  };

  const handleBack = () => {
    if (onBack) {
      onBack();
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/demo/svc', { replace: true });
  };

  return (
    <header ref={headerRef} className={`ha-header${scrolled ? ' is-scrolled' : ''}`}>
      <button type="button" className="ha-circle-btn" aria-label="返回" onClick={handleBack}>
        <ChevronLeft size={21} strokeWidth={2.2} />
      </button>
      <h1 className="ha-header-title">
        <button type="button" className="rt-top-btn" onClick={scrollToTop}>
          {title}
        </button>
      </h1>
      <div className="ha-header-right">{right ?? <span className="ha-circle-spacer" />}</div>
    </header>
  );
}

export interface ArchiveMenuItem {
  key: string;
  label: string;
  icon: ReactNode;
  active?: boolean;
  dividerBefore?: boolean;
  onClick: () => void;
}

/** 1:1 复用生活记账 iOS 26 液态玻璃右上角悬浮菜单 */
export function ArchiveGlassMenu({ items, ariaLabel = '更多操作' }: { items: ArchiveMenuItem[]; ariaLabel?: string }) {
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

  if (items.length === 0) return null;

  return (
    <div className="ha-menu-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`ha-circle-btn${open ? ' is-open' : ''}`}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <MoreHorizontal size={20} strokeWidth={2.2} />
      </button>
      {mounted && (
        <div className={`ha-glass-menu${shown ? ' is-open' : ''}`} role="menu">
          <div className="ha-pop-inner">
            {items.map((item) => (
              <div key={item.key}>
                {item.dividerBefore && <hr className="ha-menu-div" />}
                <button
                  type="button"
                  role="menuitem"
                  className={`ha-menu-item${item.active ? ' is-active' : ''}`}
                  onClick={() => {
                    setOpen(false);
                    item.onClick();
                  }}
                >
                  <span className="ha-menu-ic" aria-hidden="true">
                    {item.icon}
                  </span>
                  <span>{item.label}</span>
                  {item.active && <i className="ha-menu-dot" aria-hidden="true" />}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** 4 项体征指标的克制配色与图标（Apple Health 风格） */
export const KIND_STYLE: Record<Kind, { color: string; tint: string; icon: ReactNode }> = {
  bp: { color: '#e11d48', tint: 'rgba(225, 29, 72, 0.1)', icon: <HeartPulse size={15} strokeWidth={2.2} /> },
  glucose: { color: '#ea580c', tint: 'rgba(234, 88, 12, 0.1)', icon: <Droplet size={15} strokeWidth={2.2} /> },
  hr: { color: '#7c3aed', tint: 'rgba(124, 58, 237, 0.1)', icon: <Activity size={15} strokeWidth={2.2} /> },
  weight: { color: '#059669', tint: 'rgba(5, 150, 105, 0.1)', icon: <Scale size={15} strokeWidth={2.2} /> },
};

/** 中国成人 BMI 分类（WS/T 428-2013） */
function bmiMeta(bmi: number): { label: string; color: string; tint: string; pct: number } {
  // 映射到 [14, 34] 区间用于细刻度条定位
  const pct = Math.max(4, Math.min(96, ((bmi - 14) / 20) * 100));
  if (bmi < 18.5) return { label: '偏轻', color: '#2563eb', tint: 'rgba(37, 99, 235, 0.1)', pct };
  if (bmi < 24) return { label: '正常', color: '#059669', tint: 'rgba(5, 150, 105, 0.1)', pct };
  if (bmi < 28) return { label: '偏重', color: '#d97706', tint: 'rgba(217, 119, 6, 0.1)', pct };
  return { label: '偏胖', color: '#e11d48', tint: 'rgba(225, 29, 72, 0.1)', pct };
}

/** 极细 BMI 区间刻度条 */
export function BmiGauge({ bmi }: { bmi: number }) {
  const m = bmiMeta(bmi);
  return (
    <section className="ha-bmi" aria-label={`BMI ${bmi.toFixed(1)}，${m.label}`}>
      <div className="ha-bmi-head">
        <span>BMI 体质参考</span>
        <span className="ha-bmi-badge" style={{ color: m.color, background: m.tint }}>
          {bmi.toFixed(1)} · {m.label}
        </span>
      </div>
      <div className="ha-bmi-track" aria-hidden="true">
        <span className="ha-bmi-seg is-low" style={{ width: '22.5%' }} />
        <span className="ha-bmi-seg is-ok" style={{ width: '27.5%' }} />
        <span className="ha-bmi-seg is-warn" style={{ width: '20%' }} />
        <span className="ha-bmi-seg is-high" style={{ width: '30%' }} />
        <i className="ha-bmi-dot" style={{ left: `${m.pct}%`, borderColor: m.color }} />
      </div>
      <div className="ha-bmi-ticks" aria-hidden="true">
        <span>偏轻</span>
        <span>正常 18.5–23.9</span>
        <span>偏胖</span>
      </div>
    </section>
  );
}
