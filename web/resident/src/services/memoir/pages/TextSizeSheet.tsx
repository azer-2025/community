import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export const TEXT_SIZES = [14, 16, 18, 20, 22, 26, 30] as const;

const FALLBACK_SAMPLE =
  '那年秋天的傍晚，院子里的桂花开得正盛。晚风顺着青砖墙吹过屋檐，灶房里飘出刚出锅的米香。父亲坐在藤椅上慢悠悠地摇着蒲扇，讲起年轻时渡江谋生的旧事，灯影把一家人的笑声拉得很长很长，仿佛时光也在那一刻停住了脚步。';

/** 将正文拆成 2～3 字短词，供字号变化时做 1:1 FLIP 位移 + 缩放丝滑重排动画 */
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
 * - 拖拽滑块完全隔离背景翻页手势，且拖动中仅本地预览、点击「完成」再提交全书重排，保证 60fps 零卡顿；
 * - 每次字号切换同时执行 FLIP 位置 + 字号比例缩放（translate3d + scale），文字如参考视频般柔滑流淌换行。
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
  const [dragPct, setDragPct] = useState<number | null>(null);
  const currentSize = TEXT_SIZES[idx];
  const tokens = useMemo(() => tokenizePreview(sampleText), [sampleText]);
  const pageCount = useMemo(() => estimatePages(currentSize), [estimatePages, currentSize]);

  const trackRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  const tokenRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const prevStateRef = useRef<{ size: number; rects: Map<number, { left: number; top: number }> } | null>(null);
  const rafRef = useRef<number>(0);

  const commitAndClose = () => {
    onChange(currentSize);
    onClose();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onChange(currentSize);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [currentSize, onChange, onClose]);

  useEffect(
    () => () => {
      window.cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  // 1:1 丝滑 FLIP 位移 + 比例缩放重排动效（translate3d + scale，rAF 双帧确保 Safari/WebKit 必触发过渡）
  useLayoutEffect(() => {
    window.cancelAnimationFrame(rafRef.current);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const prev = prevStateRef.current;

    const nextRects = new Map<number, { left: number; top: number }>();
    tokenRefs.current.forEach((el, i) => {
      if (!el) return;
      el.style.transition = 'none';
      el.style.transform = '';
      const r = el.getBoundingClientRect();
      nextRects.set(i, { left: r.left, top: r.top });
    });

    if (prev && !reduced && prev.size !== currentSize && prev.rects.size > 0) {
      const scaleRatio = prev.size / currentSize;
      const animated: HTMLSpanElement[] = [];

      tokenRefs.current.forEach((el, i) => {
        if (!el) return;
        const p = prev.rects.get(i);
        const n = nextRects.get(i);
        if (!p || !n) return;
        const dx = p.left - n.left;
        const dy = p.top - n.top;
        el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scaleRatio.toFixed(4)})`;
        animated.push(el);
      });

      if (animated.length > 0) {
        // 强制应用起始帧后在下一帧启动平滑过渡，彻底避免 WebKit 合并丢帧
        void animated[0].getBoundingClientRect();
        rafRef.current = window.requestAnimationFrame(() => {
          for (const el of animated) {
            el.style.transition = 'transform 0.42s cubic-bezier(0.22, 1, 0.36, 1)';
            el.style.transform = 'translate3d(0, 0, 0) scale(1)';
          }
        });
      }
    }

    prevStateRef.current = { size: currentSize, rects: nextRects };
  }, [currentSize]);

  const applyIdx = (nextIdx: number) => {
    const clamped = Math.max(0, Math.min(TEXT_SIZES.length - 1, nextIdx));
    if (clamped !== idx) setIdx(clamped);
  };

  const updateFromClientX = (clientX: number, followThumb: boolean) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    if (followThumb) setDragPct(ratio * 100);
    const nextIdx = Math.round(ratio * (TEXT_SIZES.length - 1));
    applyIdx(nextIdx);
  };

  const snappedPct = (idx / (TEXT_SIZES.length - 1)) * 100;
  const shownPct = dragPct ?? snappedPct;
  const isDragging = dragPct !== null;

  return createPortal(
    <div
      className="mr-ts-mask"
      data-no-drawer
      onPointerDown={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        aria-label="关闭字体大小设置"
        style={{ position: 'absolute', inset: 0, border: 0, background: 'transparent', padding: 0 }}
        onClick={commitAndClose}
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

        {/* 7 档离散刻度滑块（跟手平滑拖动 + 松手吸附刻度） */}
        <div className="mr-ts-slider-row">
          <button type="button" className="mr-ts-a is-sm" aria-label="减小字号" onClick={() => applyIdx(idx - 1)}>
            A
          </button>

          <div
            ref={trackRef}
            className={`mr-ts-track-wrap${isDragging ? ' is-dragging' : ''}`}
            role="slider"
            tabIndex={0}
            aria-label="调整正文字号"
            aria-valuemin={TEXT_SIZES[0]}
            aria-valuemax={TEXT_SIZES[TEXT_SIZES.length - 1]}
            aria-valuenow={currentSize}
            aria-valuetext={`${currentSize} 像素`}
            onPointerDown={(e) => {
              e.stopPropagation();
              draggingRef.current = true;
              e.currentTarget.setPointerCapture(e.pointerId);
              updateFromClientX(e.clientX, true);
            }}
            onPointerMove={(e) => {
              if (!draggingRef.current) return;
              e.stopPropagation();
              updateFromClientX(e.clientX, true);
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              draggingRef.current = false;
              setDragPct(null);
            }}
            onPointerCancel={(e) => {
              e.stopPropagation();
              draggingRef.current = false;
              setDragPct(null);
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
            <div className="mr-ts-track-fill" style={{ width: `${shownPct}%` }} />
            <div className="mr-ts-ticks" aria-hidden="true">
              {TEXT_SIZES.map((s, i) => (
                <span key={s} className={`mr-ts-tick${i <= idx ? ' is-on' : ''}`} />
              ))}
            </div>
            <div className="mr-ts-thumb" style={{ left: `${shownPct}%` }} aria-hidden="true" />
          </div>

          <button type="button" className="mr-ts-a is-lg" aria-label="增大字号" onClick={() => applyIdx(idx + 1)}>
            A
          </button>
        </div>

        {/* 底部纯黑全宽胶囊主按钮 */}
        <button type="button" className="mr-ts-done" onClick={commitAndClose}>
          完成
        </button>
      </div>
    </div>,
    document.body,
  );
}
