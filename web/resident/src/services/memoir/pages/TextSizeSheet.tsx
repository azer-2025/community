import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export const TEXT_SIZES = [14, 16, 18, 20, 22, 26, 30] as const;

const FALLBACK_SAMPLE =
  '那年秋天的傍晚，院子里的桂花开得正盛。晚风顺着青砖墙吹过屋檐，灶房里飘出刚出锅的米香。父亲坐在藤椅上慢悠悠地摇着蒲扇，讲起年轻时渡江谋生的旧事，灯影把一家人的笑声拉得很长很长，仿佛时光也在那一刻停住了脚步。';

/** 将正文拆成 2～3 字的短词片段，供字号变化时做 1:1 FLIP 丝滑重排动画 */
function tokenizePreview(text: string): string[] {
  const clean = text.replace(/\s+/g, ' ').trim() || FALLBACK_SAMPLE;
  const tokens: string[] = [];
  let buf = '';
  for (const ch of Array.from(clean)) {
    buf += ch;
    const isPunct = /[，。！？；：、,.!?;: ]/.test(ch);
    if (isPunct || buf.length >= 2) {
      tokens.push(buf);
      buf = '';
    }
    if (tokens.length >= 96) break;
  }
  if (buf) tokens.push(buf);
  return tokens;
}

function nearestIndex(size: number): number {
  let best = 0;
  let diff = Math.abs(TEXT_SIZES[0] - size);
  for (let i = 1; i < TEXT_SIZES.length; i += 1) {
    const d = Math.abs(TEXT_SIZES[i] - size);
    if (d < diff) {
      diff = d;
      best = i;
    }
  }
  return best;
}

/**
 * 1:1 复刻 Text Size Preview 悬浮纯白底页弹窗：
 * - 居中大圆角（32px）纯白底页 + 顶部拖拽横条 + 居中标题与章节副标
 * - 实时 FLIP 丝滑重排正文预览（底部柔和白雾渐隐）
 * - 左「正文 XX px」 / 右「章节 · XX 页」实时页数联动读数
 * - 7 档离散刻度滑块（小 A — 黑白进度轨道与刻度线 — 大 A，纯白圆滑块跟手拖拽/点击吸附）
 * - 底部纯黑全宽胶囊「完成」主按钮
 */
export function TextSizeSheet({
  bookTitle,
  chapterLabel,
  sampleText,
  value,
  estimatePages,
  onChange,
  onClose,
}: {
  bookTitle: string;
  chapterLabel: string;
  sampleText: string;
  value: number;
  estimatePages: (size: number) => number;
  onChange: (size: number) => void;
  onClose: () => void;
}) {
  const [idx, setIdx] = useState(() => nearestIndex(value));
  const currentSize = TEXT_SIZES[idx];
  const tokens = useMemo(() => tokenizePreview(sampleText), [sampleText]);
  const pageCount = useMemo(() => estimatePages(currentSize), [estimatePages, currentSize]);

  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const tokenRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const prevRectsRef = useRef<Map<number, { left: number; top: number }>>(new Map());
  const mountedRef = useRef(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // 1:1 FLIP 文字重排动效：每次切换档位，短词平滑滑移至新换行坐标
  useLayoutEffect(() => {
    void currentSize;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const nextRects = new Map<number, { left: number; top: number }>();

    tokenRefs.current.forEach((el, i) => {
      if (!el) return;
      // 先清除旧 transform 拿到准确目标布局位置
      el.style.transition = 'none';
      el.style.transform = '';
      const r = el.getBoundingClientRect();
      nextRects.set(i, { left: r.left, top: r.top });
    });

    if (mountedRef.current && !reduced && prevRectsRef.current.size > 0) {
      const moved: HTMLSpanElement[] = [];
      tokenRefs.current.forEach((el, i) => {
        if (!el) return;
        const prev = prevRectsRef.current.get(i);
        const next = nextRects.get(i);
        if (!prev || !next) return;
        const dx = prev.left - next.left;
        const dy = prev.top - next.top;
        if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
          el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
          moved.push(el);
        }
      });

      if (moved.length > 0) {
        // 触发一次回流，再以苹果弹簧曲线滑向新位置
        void moved[0].getBoundingClientRect();
        for (const el of moved) {
          el.style.transition = 'transform 0.34s cubic-bezier(0.28, 0.84, 0.42, 1)';
          el.style.transform = 'translate3d(0, 0, 0)';
        }
      }
    }

    prevRectsRef.current = nextRects;
    mountedRef.current = true;
  }, [currentSize]);

  const applyIdx = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TEXT_SIZES.length - 1, nextIdx));
    if (clamped !== idx) {
      setIdx(clamped);
      onChange(TEXT_SIZES[clamped]);
    }
  };

  const pickFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const nextIdx = Math.round(ratio * (TEXT_SIZES.length - 1));
    applyIdx(nextIdx);
  };

  const pct = (idx / (TEXT_SIZES.length - 1)) * 100;

  return (
    <div className="mr-ts-mask">
      <button
        type="button"
        aria-label="关闭字体大小设置"
        style={{ position: 'absolute', inset: 0, border: 0, background: 'transparent', padding: 0 }}
        onClick={onClose}
      />
      <div
        className="mr-ts-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="字体大小"
        style={{ position: 'relative', zIndex: 1 }}
      >
        <span className="mr-ts-grab" aria-hidden="true" />

        <div className="mr-ts-head">
          <h3>字体大小</h3>
          <p>
            {bookTitle} · {chapterLabel}
          </p>
        </div>

        {/* 实时文字重排预览窗（底部柔和渐隐） */}
        <div className="mr-ts-preview" style={{ fontSize: `${currentSize}px` }}>
          <div className="mr-ts-passage">
            {tokens.map((tok, i) => (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: 固定拆词序列
                key={i}
                ref={(node) => {
                  tokenRefs.current[i] = node;
                }}
                className="mr-ts-tok"
              >
                {tok}
              </span>
            ))}
          </div>
        </div>

        {/* 实时字号与页数读数 */}
        <div className="mr-ts-meta">
          <span>
            正文 <b>{currentSize} px</b>
          </span>
          <span>
            {chapterLabel} · <b>{pageCount} 页</b>
          </span>
        </div>

        {/* 7 档离散刻度滑块 */}
        <div className="mr-ts-slider-row">
          <button type="button" className="mr-ts-a is-sm" aria-label="减小字号" onClick={() => applyIdx(idx - 1)}>
            A
          </button>

          <div
            ref={trackRef}
            className="mr-ts-track-wrap"
            role="slider"
            tabIndex={0}
            aria-label="调整正文字号"
            aria-valuemin={TEXT_SIZES[0]}
            aria-valuemax={TEXT_SIZES[TEXT_SIZES.length - 1]}
            aria-valuenow={currentSize}
            aria-valuetext={`${currentSize} 像素`}
            onPointerDown={(e) => {
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              pickFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return;
              pickFromClientX(e.clientX);
            }}
            onPointerUp={() => {
              draggingRef.current = false;
            }}
            onPointerCancel={() => {
              draggingRef.current = false;
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                applyIdx(idx - 1);
              } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                applyIdx(idx + 1);
              }
            }}
          >
            <div className="mr-ts-track-bg" />
            <div className="mr-ts-track-fill" style={{ width: `${pct}%` }} />
            <div className="mr-ts-ticks" aria-hidden="true">
              {TEXT_SIZES.map((s, i) => (
                <span key={s} className={`mr-ts-tick${i <= idx ? ' is-on' : ''}`} />
              ))}
            </div>
            <div className="mr-ts-thumb" style={{ left: `${pct}%` }} aria-hidden="true" />
          </div>

          <button type="button" className="mr-ts-a is-lg" aria-label="增大字号" onClick={() => applyIdx(idx + 1)}>
            A
          </button>
        </div>

        {/* 底部纯黑全宽胶囊主按钮 */}
        <button type="button" className="mr-ts-done" onClick={onClose}>
          完成
        </button>
      </div>
    </div>
  );
}
