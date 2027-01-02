import { ArrowUpRight, ChevronLeft, FileText, Hospital, Sparkles } from 'lucide-react';
import { type CSSProperties, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { dayText, type ReportBrief } from './api';
import './report-bookshelf.css';

interface BookTheme {
  coverBg: string;
  spineBg: string;
  spineInk: string;
  accent: string;
  dot: string;
}

const BOOK_THEMES: BookTheme[] = [
  {
    coverBg: 'linear-gradient(155deg, #eef4f1 0%, #c8dfd4 52%, #a6cab9 100%)',
    spineBg: 'linear-gradient(180deg, #355245 0%, #243a31 100%)',
    spineInk: '#f4faf7',
    accent: '#235340',
    dot: '#5eead4',
  },
  {
    coverBg: 'linear-gradient(155deg, #f8f1e7 0%, #ebd2b2 55%, #dbb88f 100%)',
    spineBg: 'linear-gradient(180deg, #6e4e35 0%, #4e3623 100%)',
    spineInk: '#fdf8f2',
    accent: '#6b4226',
    dot: '#fbbf24',
  },
  {
    coverBg: 'linear-gradient(155deg, #edf3fb 0%, #c7dcf5 55%, #a7c7ee 100%)',
    spineBg: 'linear-gradient(180deg, #314b6e 0%, #21344f 100%)',
    spineInk: '#f4f8fe',
    accent: '#1d4ed8',
    dot: '#93c5fd',
  },
  {
    coverBg: 'linear-gradient(155deg, #f5effa 0%, #dbc9ee 55%, #c5ace0 100%)',
    spineBg: 'linear-gradient(180deg, #4f3a69 0%, #37274b 100%)',
    spineInk: '#faf7fe',
    accent: '#6d28d9',
    dot: '#d8b4fe',
  },
  {
    coverBg: 'linear-gradient(155deg, #f4f4f6 0%, #d9dbe2 55%, #c0c4cf 100%)',
    spineBg: 'linear-gradient(180deg, #3a3d46 0%, #262830 100%)',
    spineInk: '#f6f7f9',
    accent: '#374151',
    dot: '#d1d5db',
  },
  {
    coverBg: 'linear-gradient(155deg, #fdf0ec 0%, #f3cbc0 55%, #e6ae9f 100%)',
    spineBg: 'linear-gradient(180deg, #6e3932 0%, #4f2621 100%)',
    spineInk: '#fff7f5',
    accent: '#9a3412',
    dot: '#fca5a5',
  },
];

const URGENT_THEME: BookTheme = {
  coverBg: 'linear-gradient(155deg, #fff0f3 0%, #facad4 55%, #f0a8b8 100%)',
  spineBg: 'linear-gradient(180deg, #7c2438 0%, #581726 100%)',
  spineInk: '#fff5f7',
  accent: '#be123c',
  dot: '#fda4af',
};

function themeOf(r: ReportBrief, idx: number): BookTheme {
  if (r.urgent) return URGENT_THEME;
  return BOOK_THEMES[idx % BOOK_THEMES.length];
}

export interface ReportBookShelfProps {
  reports: ReportBrief[];
  onOpenReport: (r: ReportBrief) => void;
}

/**
 * 1:1 复刻 Cubbi 3D 透视书架 / 实体病历档案册：
 * - 每份报告呈现为带 3D 景深倾斜的精装档案薄板，正面书脊展示报告标题与状态点
 * - 点击任意书脊丝滑立起翻平为居中大封面预览卡，展示医院、日期、异常摘要
 * - 点击底部「打开报告解读」进入报告详情页，点击空白或返回键丝滑合回书架
 */
export function ReportBookShelf({ reports, onOpenReport }: ReportBookShelfProps) {
  const [selected, setSelected] = useState<{ report: ReportBrief; theme: BookTheme } | null>(null);

  useEffect(() => {
    if (!selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelected(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected]);

  return (
    <>
      <section className="rbs-shelf" aria-label="3D 报告档案书架">
        {reports.map((r, idx) => {
          const theme = themeOf(r, idx);
          const dateLabel = dayText(r.report_date ?? r.created_at);
          const statusText = r.urgent
            ? '建议就医'
            : r.abnormal > 0
              ? `${r.abnormal} 项异常`
              : r.rechecks > 0
                ? `${r.rechecks} 项复查`
                : '指标正常';

          return (
            <button
              key={r.id}
              type="button"
              className="rbs-slab"
              style={
                {
                  '--rbs-i': idx,
                  '--rbs-z': idx + 1,
                } as CSSProperties
              }
              onClick={() => setSelected({ report: r, theme })}
            >
              {/* 3D 倾斜顶面封面 */}
              <span className="rbs-top" style={{ background: theme.coverBg }} aria-hidden="true">
                <span className="rbs-top-sheen" />
                <span className="rbs-top-grid" />
                <span className="rbs-top-meta">
                  <span className="rbs-top-kind" style={{ color: theme.accent }}>
                    {r.kind_name}
                  </span>
                  <span className="rbs-top-date">{dateLabel}</span>
                </span>
                <span className="rbs-top-hosp">{r.hospital || '医疗机构报告'}</span>
                <span className="rbs-top-foot">
                  <span>{statusText}</span>
                  <span>共 {r.items} 项</span>
                </span>
              </span>

              {/* 正面立体书脊 */}
              <span
                className="rbs-spine"
                style={{
                  background: theme.spineBg,
                  color: theme.spineInk,
                }}
              >
                <span
                  className="rbs-spine-dot"
                  style={{ background: r.abnormal > 0 || r.urgent ? '#fbbf24' : theme.dot }}
                  aria-hidden="true"
                />
                <span className="rbs-spine-title">{r.title}</span>
                <span className="rbs-spine-count">{r.abnormal > 0 ? `${r.abnormal} 异常` : `${r.items} 项`}</span>
              </span>
            </button>
          );
        })}
      </section>

      {/* 两段式展开：点击书脊后丝滑立起为居中封面预览卡（1:1 复刻视频 00:08） */}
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
                  style={{ background: selected.theme.coverBg }}
                  onClick={() => {
                    const target = selected.report;
                    setSelected(null);
                    onOpenReport(target);
                  }}
                >
                  <div className="rbs-pc-sheen" aria-hidden="true" />
                  <div className="rbs-pc-top">
                    <span className="rbs-pc-pill" style={{ color: selected.theme.accent }}>
                      <Sparkles size={12} strokeWidth={2.2} aria-hidden="true" />
                      {dayText(selected.report.report_date ?? selected.report.created_at)}
                    </span>
                    <span className="rbs-pc-status">
                      {selected.report.urgent
                        ? '建议尽快就医'
                        : selected.report.abnormal > 0
                          ? `${selected.report.abnormal} 项异常`
                          : '未见异常'}
                    </span>
                  </div>

                  <div className="rbs-pc-center">
                    <h2 className="rbs-pc-title">{selected.report.title}</h2>
                    {selected.report.hospital && (
                      <p className="rbs-pc-hosp">
                        <Hospital size={14} strokeWidth={2} aria-hidden="true" />
                        {selected.report.hospital}
                      </p>
                    )}
                  </div>

                  {selected.report.abnormal_names.length > 0 ? (
                    <div className="rbs-pc-chips">
                      {selected.report.abnormal_names.slice(0, 4).map((name) => (
                        <span key={name} className="rbs-pc-chip">
                          {name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className="rbs-pc-chips">
                      <span className="rbs-pc-chip is-ok">全部 {selected.report.items} 项指标平稳</span>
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
