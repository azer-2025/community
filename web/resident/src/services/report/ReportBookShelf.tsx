import { ArrowUpRight, ChevronLeft, FileText, Hospital } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import coverBooks from '../community/covers/books.webp';
import coverCamping from '../community/covers/camping.webp';
import coverCourtyard from '../community/covers/courtyard.webp';
import coverGarden from '../community/covers/garden.webp';
import coverLantern from '../community/covers/lantern.webp';
import coverReading from '../community/covers/reading.webp';
import coverSport from '../community/covers/sport.webp';
import coverSpring from '../community/covers/spring.webp';
import { dayText, type ReportBrief } from './api';
import './report-bookshelf.css';

interface BookStyle {
  img: string;
  spineBg: string;
  spineInk: string;
  icon: string;
}

const BOOK_STYLES: BookStyle[] = [
  { img: coverGarden, spineBg: '#3a4a3f', spineInk: '#f4f7f4', icon: '🌿' },
  { img: coverCourtyard, spineBg: '#6c523e', spineInk: '#fdf8f3', icon: '🩺' },
  { img: coverSpring, spineBg: '#375063', spineInk: '#f2f7fb', icon: '🧪' },
  { img: coverLantern, spineBg: '#5e2c2b', spineInk: '#fff5f4', icon: '🫀' },
  { img: coverCamping, spineBg: '#323740', spineInk: '#f5f6f8', icon: '🩻' },
  { img: coverReading, spineBg: '#7a634b', spineInk: '#fcf8f2', icon: '🧬' },
  { img: coverSport, spineBg: '#2e4954', spineInk: '#f1f8fa', icon: '📋' },
  { img: coverBooks, spineBg: '#4c3f57', spineInk: '#f8f5fb', icon: '📖' },
];

function styleOf(idx: number): BookStyle {
  return BOOK_STYLES[idx % BOOK_STYLES.length];
}

export interface ReportBookShelfProps {
  reports: ReportBrief[];
  onOpenReport: (r: ReportBrief) => void;
}

/**
 * 1:1 复刻 Cubbi 3D 透视书架：
 * - 紧致纵深堆叠（一屏可见 7–8 本精装薄板，绝无多余空白）
 * - 随外层 .r-scroll 滚动实时驱动每本书的 3D 俯仰角（越靠上越贴近书脊、越靠下封面展开越大）与景深缩放
 * - 超薄精装书脊仅放居中精致标题；顶面满幅高质感摄影封面，零压扁小字
 * - 点击任意书脊丝滑翻平展开成 1:1 正方形大封面预览卡（同 Cubbi 00:08）
 */
export function ReportBookShelf({ reports, onOpenReport }: ReportBookShelfProps) {
  const [selected, setSelected] = useState<{ report: ReportBrief; style: BookStyle } | null>(null);
  const shelfRef = useRef<HTMLElement | null>(null);
  const slabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  // 随滚动实时更新每本精装书的 3D 倾斜角与景深缩放（纯 DOM CSS 变量，零 React 重渲染，60fps）
  useEffect(() => {
    void reports.length;
    const shelf = shelfRef.current;
    if (!shelf) return;
    const scroller = shelf.closest('.r-scroll') ?? window;
    let rafId = 0;

    const updatePerspective = () => {
      rafId = 0;
      const vh = window.innerHeight || 800;
      const center = vh * 0.48;
      const half = vh * 0.52;

      for (const el of slabRefs.current) {
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const mid = rect.top + rect.height * 0.65;
        // ny: -1 (顶部) -> 0 (中部) -> +1 (底部)
        const ny = Math.max(-1.2, Math.min(1.2, (mid - center) / half));
        // 越靠上俯仰越大（76deg 几乎只见书脊），越靠下越翻开（42deg 露出大幅封面图）
        const tilt = 61 - ny * 17;
        // 靠中间偏下最大，两端略微收敛
        const scale = 0.87 + 0.13 * Math.max(0, 1 - Math.abs(ny - 0.12) * 0.65);
        // 顶部和最底部极轻微柔隐
        const edge = Math.abs(ny);
        const opacity = edge > 0.96 ? Math.max(0.28, 1 - (edge - 0.96) * 2.2) : 1;

        el.style.setProperty('--rbs-tilt', `${tilt.toFixed(1)}deg`);
        el.style.setProperty('--rbs-sc', scale.toFixed(3));
        el.style.setProperty('--rbs-op', opacity.toFixed(3));
      }
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(updatePerspective);
    };

    updatePerspective();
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
          const st = styleOf(idx);
          return (
            <button
              key={r.id}
              ref={(node) => {
                slabRefs.current[idx] = node;
              }}
              type="button"
              className="rbs-slab"
              style={
                {
                  '--rbs-z': idx + 1,
                } as CSSProperties
              }
              onClick={() => setSelected({ report: r, style: st })}
            >
              {/* 满幅高质感摄影封面顶面（无压扁小字） */}
              <span className="rbs-top" aria-hidden="true">
                <img src={st.img} alt="" className="rbs-top-img" draggable={false} />
                <span className="rbs-top-sheen" />
              </span>

              {/* 超薄精装书脊（仅居中精致图标 + 标题） */}
              <span
                className="rbs-spine"
                style={{
                  background: st.spineBg,
                  color: st.spineInk,
                }}
              >
                <span className="rbs-spine-ic" aria-hidden="true">
                  {r.urgent ? '⚠️' : r.abnormal > 0 ? '🔸' : st.icon}
                </span>
                <span className="rbs-spine-title">{r.title}</span>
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
                  className="rbs-preview-card"
                  onClick={() => {
                    const target = selected.report;
                    setSelected(null);
                    onOpenReport(target);
                  }}
                >
                  <img src={selected.style.img} alt="" className="rbs-pc-img" draggable={false} />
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
