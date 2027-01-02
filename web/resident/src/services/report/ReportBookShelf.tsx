import { ArrowUpRight, ChevronLeft, FileText, Hospital } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { dayText, type ReportBrief } from './api';
import './report-bookshelf.css';

interface BookTheme {
  /** 满幅极简治愈系自然/建筑光影封面（高对比层次，无压扁文字） */
  coverBg: string;
  /** 封面叠加柔和自然景深光斑/山海层次 */
  artClass: string;
  spineBg: string;
  spineInk: string;
  icon: string;
}

const BOOK_THEMES: BookTheme[] = [
  {
    coverBg: 'linear-gradient(165deg, #214e4a 0%, #3d7d74 38%, #9ecbc0 76%, #d9ede6 100%)',
    artClass: 'is-art-fjord',
    spineBg: '#2e4a45',
    spineInk: '#f4faf8',
    icon: '🌿',
  },
  {
    coverBg: 'linear-gradient(160deg, #1d3557 0%, #457b9d 44%, #a8dadc 82%, #f1faee 100%)',
    artClass: 'is-art-ocean',
    spineBg: '#243c56',
    spineInk: '#f2f7fc',
    icon: '🩺',
  },
  {
    coverBg: 'linear-gradient(162deg, #5c3a21 0%, #a96e44 42%, #e0b084 78%, #f7e6d4 100%)',
    artClass: 'is-art-dune',
    spineBg: '#5e402a',
    spineInk: '#fdf7f1',
    icon: '☀️',
  },
  {
    coverBg: 'linear-gradient(165deg, #d8d5ce 0%, #ebe8e1 48%, #c9c4b9 100%)',
    artClass: 'is-art-linen',
    spineBg: '#d8d4cc',
    spineInk: '#2c2a27',
    icon: '📋',
  },
  {
    coverBg: 'linear-gradient(160deg, #2b2d42 0%, #5c5470 46%, #b9b4c7 84%, #ebe8f2 100%)',
    artClass: 'is-art-dusk',
    spineBg: '#323044',
    spineInk: '#f6f5fa',
    icon: '🧪',
  },
  {
    coverBg: 'linear-gradient(162deg, #6d2e46 0%, #a26769 44%, #d5b9b2 80%, #f5ebe8 100%)',
    artClass: 'is-art-sunset',
    spineBg: '#663244',
    spineInk: '#fff6f8',
    icon: '🫀',
  },
  {
    coverBg: 'linear-gradient(165deg, #283618 0%, #606c38 46%, #b5c489 82%, #eef2df 100%)',
    artClass: 'is-art-moss',
    spineBg: '#3a4726',
    spineInk: '#f6f9ef',
    icon: '🧬',
  },
  {
    coverBg: 'linear-gradient(160deg, #1b263b 0%, #415a77 45%, #778da9 78%, #e0e1dd 100%)',
    artClass: 'is-art-glacier',
    spineBg: '#223047',
    spineInk: '#f2f6fb',
    icon: '🩻',
  },
];

function themeOf(idx: number): BookTheme {
  return BOOK_THEMES[idx % BOOK_THEMES.length];
}

export interface ReportBookShelfProps {
  reports: ReportBrief[];
  onOpenReport: (r: ReportBrief) => void;
}

/**
 * 1:1 复刻 Cubbi 单视点 3D 透视书架：
 * - 视点锁定在屏幕中线（地平线）：
 *   · 上半屏（ny < 0）：从下仰视，书脊在上、底面梯形在下向远方收窄；
 *   · 屏幕正中（ny ≈ 0）：平视，只露出超薄 17px 水平精装书脊（同视频中 Birthday!）；
 *   · 下半屏（ny > 0）：从上俯视，顶面梯形在上向远方收窄、书脊在下；
 * - 上下滚动时每本书跨过中线无缝从「俯视顶面 → 平视纯书脊 → 仰视底面」实时 60fps 翻转
 * - 点击任意书脊两段式翻平为居中大封面预览卡（同 Cubbi 00:08）
 */
export function ReportBookShelf({ reports, onOpenReport }: ReportBookShelfProps) {
  const [selected, setSelected] = useState<{ report: ReportBrief; theme: BookTheme } | null>(null);
  const shelfRef = useRef<HTMLElement | null>(null);
  const bookRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  // 单视点 3D 透视实时驱动（纯 DOM CSS 变量，零 React 重渲染，60fps）
  useEffect(() => {
    void reports.length;
    const shelf = shelfRef.current;
    if (!shelf) return;
    const scroller = shelf.closest('.r-scroll') ?? window;
    let rafId = 0;

    const update = () => {
      rafId = 0;
      const vh = window.innerHeight || 820;
      // 地平线位于屏幕正中偏上一点，与 Cubbi 视频构图一致
      const horizonY = vh * 0.45;
      const span = vh * 0.46;

      for (const el of bookRefs.current) {
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const midY = rect.top + rect.height * 0.5;
        // ny: -1（顶部） -> 0（中线平视） -> +1（底部）
        const ny = Math.max(-1.25, Math.min(1.25, (midY - horizonY) / span));
        const absN = Math.min(1, Math.abs(ny));
        // 越靠近中线，夹角越接近 89deg（几乎完全平视只剩书脊）；越靠上下两端越展开到 42deg
        const tiltDeg = 89 - absN ** 0.88 * 47;
        const topOp = ny > 0.03 ? Math.min(1, (ny - 0.03) * 6) : 0;
        const botOp = ny < -0.03 ? Math.min(1, (-ny - 0.03) * 6) : 0;
        // 中央略宽、上下两端微收窄营造真实镜头纵深
        const scale = 0.91 + 0.09 * Math.max(0, 1 - absN * 0.55);
        // 离地平线越近 z-index 越高，保证自然遮挡层次
        const z = Math.round(50 - absN * 30);

        el.style.setProperty('--top-tilt', `${tiltDeg.toFixed(1)}deg`);
        el.style.setProperty('--bot-tilt', `${(-tiltDeg).toFixed(1)}deg`);
        el.style.setProperty('--top-op', topOp.toFixed(3));
        el.style.setProperty('--bot-op', botOp.toFixed(3));
        el.style.setProperty('--sc', scale.toFixed(3));
        el.style.zIndex = String(z);
      }
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(update);
    };

    update();
    scroller.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      scroller.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', schedule);
    };
  }, [reports.length]);

  return (
    <>
      <section ref={shelfRef} className="rbs-shelf" aria-label="3D 报告档案书架">
        {reports.map((r, idx) => {
          const theme = themeOf(idx);
          return (
            <button
              key={r.id}
              ref={(node) => {
                bookRefs.current[idx] = node;
              }}
              type="button"
              className="rbs-book"
              onClick={() => setSelected({ report: r, theme })}
            >
              {/* 下半屏可见：向后上方收窄的顶面封面 */}
              <span
                className={`rbs-face rbs-face-top ${theme.artClass}`}
                style={{ background: theme.coverBg }}
                aria-hidden="true"
              >
                <span className="rbs-art-layer" />
                <span className="rbs-face-shade" />
              </span>

              {/* 超薄精装书脊（屏幕中线平视时仅见此棱边） */}
              <span
                className="rbs-spine"
                style={{
                  background: theme.spineBg,
                  color: theme.spineInk,
                }}
              >
                <span className="rbs-spine-ic" aria-hidden="true">
                  {r.urgent ? '⚠️' : r.abnormal > 0 ? '🔸' : theme.icon}
                </span>
                <span className="rbs-spine-title">{r.title}</span>
              </span>

              {/* 上半屏可见：向后下方收窄的底面封面 */}
              <span
                className={`rbs-face rbs-face-bot ${theme.artClass}`}
                style={{ background: theme.coverBg }}
                aria-hidden="true"
              >
                <span className="rbs-art-layer" />
                <span className="rbs-face-shade is-bot" />
              </span>
            </button>
          );
        })}
      </section>

      {/* 两段式展开：点击书脊丝滑翻平为 Cubbi 同款大封面预览卡（00:08） */}
      {selected &&
        createPortal(
          <div
            className="rbs-overlay"
            data-no-drawer
            role="dialog"
            aria-modal="true"
            aria-label={selected.report.title}
          >
            <button
              type="button"
              className="rbs-backdrop"
              aria-label="合上报告预览"
              onClick={() => setSelected(null)}
            />

            <div className="rbs-preview-shell">
              <div className="rbs-preview-nav">
                <button
                  type="button"
                  className="rbs-nav-circle"
                  aria-label="返回书架"
                  onClick={() => setSelected(null)}
                >
                  <ChevronLeft size={22} strokeWidth={2.2} />
                </button>
                <span className="rbs-nav-badge">
                  <FileText size={13} strokeWidth={2.2} aria-hidden="true" />
                  {selected.report.kind_name}
                </span>
              </div>

              <div className="rbs-preview-stage">
                <button
                  type="button"
                  className={`rbs-preview-card ${selected.theme.artClass}`}
                  style={{ background: selected.theme.coverBg }}
                  onClick={() => {
                    const target = selected.report;
                    setSelected(null);
                    onOpenReport(target);
                  }}
                >
                  <span className="rbs-art-layer is-card" aria-hidden="true" />
                  <span className="rbs-pc-vignette" aria-hidden="true" />

                  <div className="rbs-pc-top">
                    <span className="rbs-pc-pill">
                      {dayText(selected.report.report_date ?? selected.report.created_at)}
                    </span>
                    <span className="rbs-pc-status">
                      {selected.report.urgent
                        ? '建议尽快就医'
                        : selected.report.abnormal > 0
                          ? `${selected.report.abnormal} 项异常`
                          : '指标正常'}
                    </span>
                  </div>

                  <div className="rbs-pc-center">
                    <h2 className="rbs-pc-title">{selected.report.title}</h2>
                    {selected.report.hospital && (
                      <p className="rbs-pc-hosp">
                        <Hospital size={13} strokeWidth={2.1} aria-hidden="true" />
                        {selected.report.hospital}
                      </p>
                    )}
                  </div>

                  {selected.report.abnormal_names.length > 0 ? (
                    <div className="rbs-pc-chips">
                      {selected.report.abnormal_names.slice(0, 3).map((name) => (
                        <span key={name} className="rbs-pc-chip">
                          {name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="rbs-pc-chips">
                      <span className="rbs-pc-chip">全部 {selected.report.items} 项指标平稳</span>
                    </div>
                  )}
                </button>
              </div>

              <div className="rbs-preview-foot">
                <span className="rbs-foot-meta">
                  共 {selected.report.items} 项指标
                  {selected.report.rechecks > 0 ? ` · ${selected.report.rechecks} 项复查` : ''}
                </span>
                <button
                  type="button"
                  className="rbs-open-btn"
                  onClick={() => {
                    const target = selected.report;
                    setSelected(null);
                    onOpenReport(target);
                  }}
                >
                  <span>打开报告解读</span>
                  <ArrowUpRight size={16} strokeWidth={2.3} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
