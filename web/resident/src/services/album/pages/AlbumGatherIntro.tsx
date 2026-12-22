import { ChevronLeft, ChevronRight, Images, Users } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../api';
import './album-gather-intro.css';

interface ScatterSlot {
  /** 散落初始偏移（相对中心 px） */
  sx: number;
  sy: number;
  /** 散落初始旋转角度 */
  srot: number;
  /** 散落初始缩放 */
  sscale: number;
  /** 3×3 九宫格目标位置（相对中心 px） */
  gx: number;
  gy: number;
  /** 错峰汇聚延迟 (0..0.28) */
  delay: number;
  /** 初始入场延迟 (ms) */
  enterMs: number;
}

/** 9 张照片的散落星空姿态 → 3×3 居中九宫格目标坐标（每格 76px + 8px 间距 = 84px 步长） */
const SLOTS: readonly ScatterSlot[] = [
  { sx: -94, sy: -108, srot: -9, sscale: 1.12, gx: -84, gy: -84, delay: 0.0, enterMs: 40 },
  { sx: 6, sy: -124, srot: 5, sscale: 0.96, gx: 0, gy: -84, delay: 0.06, enterMs: 90 },
  { sx: 96, sy: -100, srot: 10, sscale: 1.08, gx: 84, gy: -84, delay: 0.03, enterMs: 140 },
  { sx: -116, sy: 6, srot: -12, sscale: 0.94, gx: -84, gy: 0, delay: 0.1, enterMs: 180 },
  { sx: 4, sy: -12, srot: -4, sscale: 1.04, gx: 0, gy: 0, delay: 0.02, enterMs: 60 },
  { sx: 112, sy: 14, srot: 11, sscale: 1.1, gx: 84, gy: 0, delay: 0.08, enterMs: 160 },
  { sx: -86, sy: 106, srot: 8, sscale: 1.06, gx: -84, gy: 84, delay: 0.14, enterMs: 210 },
  { sx: -6, sy: 116, srot: -7, sscale: 1.14, gx: 0, gy: 84, delay: 0.12, enterMs: 120 },
  { sx: 88, sy: 102, srot: 9, sscale: 0.98, gx: 84, gy: 84, delay: 0.16, enterMs: 240 },
];

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

const GATHER_MS = 1350;
const RELEASE_MS = 420;

export function AlbumGatherIntro({
  photos,
  total,
  memberCount,
  onEnter,
  onBack,
}: {
  photos: Photo[];
  total: number;
  memberCount: number;
  onEnter: () => void;
  onBack: () => void;
}) {
  const [progress, setProgress] = useState(0);
  const [holding, setHolding] = useState(false);
  const [settled, setSettled] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [shuffleTick, setShuffleTick] = useState(0);

  const progressRef = useRef(0);
  const rafRef = useRef<number>(0);
  const downAtRef = useRef<number>(0);
  const modeRef = useRef<'idle' | 'holding' | 'auto' | 'returning'>('idle');

  const displayTotal = Math.max(total, photos.length);
  const initialShown = Math.min(displayTotal, Math.min(photos.length, 9));

  // 汇聚过程中如果相册照片 > 9 张，轻微轮换飞入的照片，还原视频里海量照片汇聚感
  useEffect(() => {
    if (photos.length <= 9 || settled) return;
    if (progress < 0.15 || progress > 0.92) return;
    const id = window.setInterval(() => setShuffleTick((n) => n + 1), 170);
    return () => window.clearInterval(id);
  }, [photos.length, settled, progress > 0.15 && progress < 0.92]);

  const tilePhotos = useMemo(() => {
    if (!photos.length) return [];
    const offset = settled ? 0 : shuffleTick;
    return Array.from({ length: 9 }, (_, i) => photos[(i + offset) % photos.length]);
  }, [photos, shuffleTick, settled]);

  const stopRaf = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
  }, []);

  useEffect(() => () => stopRaf(), [stopRaf]);

  const animateTo = useCallback(
    (target: number, durationMs: number, nextMode: 'holding' | 'auto' | 'returning') => {
      stopRaf();
      modeRef.current = nextMode;
      const startVal = progressRef.current;
      const startTime = performance.now();
      const dist = Math.abs(target - startVal);
      const actualDur = Math.max(120, durationMs * Math.max(0.2, dist));

      const step = (now: number) => {
        const t = Math.min(1, (now - startTime) / actualDur);
        const cur = startVal + (target - startVal) * (nextMode === 'returning' ? easeInOutCubic(t) : t);
        progressRef.current = cur;
        setProgress(cur);

        if (t < 1) {
          rafRef.current = requestAnimationFrame(step);
        } else {
          rafRef.current = 0;
          if (target >= 1) {
            modeRef.current = 'idle';
            setHolding(false);
            setSettled(true);
            if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
              try {
                navigator.vibrate(14);
              } catch {
                // ignore
              }
            }
          } else {
            modeRef.current = 'idle';
          }
        }
      };

      rafRef.current = requestAnimationFrame(step);
    },
    [stopRaf],
  );

  const handleEnterAlbum = useCallback(() => {
    if (leaving) return;
    setLeaving(true);
    window.setTimeout(onEnter, 340);
  }, [leaving, onEnter]);

  const handlePointerDown = () => {
    if (settled) return;
    downAtRef.current = performance.now();
    setHolding(true);
    animateTo(1, GATHER_MS, 'holding');
  };

  const handlePointerUp = () => {
    if (settled) {
      handleEnterAlbum();
      return;
    }
    if (!holding) return;
    setHolding(false);
    const heldMs = performance.now() - downAtRef.current;
    // 轻点（<280ms）自动丝滑完成汇聚；长按中途松手则弹性回退，还原视频真实手感
    if (heldMs < 280 || progressRef.current >= 0.88) {
      animateTo(1, 950, 'auto');
    } else {
      animateTo(0, RELEASE_MS, 'returning');
    }
  };

  const handlePointerCancel = () => {
    if (settled) return;
    setHolding(false);
    if (progressRef.current < 0.88) {
      animateTo(0, RELEASE_MS, 'returning');
    }
  };

  const shownCount = settled
    ? displayTotal
    : Math.round(initialShown + (displayTotal - initialShown) * easeInOutCubic(progress));

  const isGathering = holding || modeRef.current === 'auto';

  return (
    <div className={`agi-screen${leaving ? ' is-leaving' : ''}${settled ? ' is-settled' : ''}`} data-no-drawer>
      {/* 顶部极简返回 + 居中标题 */}
      <header className="agi-top">
        <button type="button" className="agi-back" aria-label="返回" onClick={onBack}>
          <ChevronLeft size={21} strokeWidth={2.2} />
        </button>
        <h1 className="agi-title">家庭相册</h1>
        <span className="agi-top-sp" aria-hidden="true" />
      </header>

      {/* 居中纯照片磁吸汇聚舞台 */}
      <main className="agi-stage-wrap">
        <div
          className="agi-watermark"
          aria-hidden="true"
          style={{
            transform: `scale(${1 - progress * 0.04})`,
            opacity: 1 - progress * 0.25,
          }}
        >
          Family
        </div>

        <div className="agi-stage">
          {/* 汇聚后绽放的暖白苹果柔光晕 */}
          <div
            className="agi-glow"
            aria-hidden="true"
            style={{
              opacity: 0.18 + progress * 0.72,
              transform: `scale(${0.72 + progress * 0.36})`,
            }}
          />

          {tilePhotos.map((photo, idx) => {
            const s = SLOTS[idx];
            const localP = Math.min(1, Math.max(0, (progress - s.delay) / (1 - s.delay)));
            const e = easeInOutCubic(localP);
            const x = s.sx + (s.gx - s.sx) * e;
            const y = s.sy + (s.gy - s.sy) * e;
            const rot = s.srot * (1 - e);
            const sc = s.sscale + (1 - s.sscale) * e;

            return (
              <div
                key={`slot-${idx}`}
                className="agi-tile-enter"
                style={{ '--enter-ms': `${s.enterMs}ms` } as CSSProperties}
              >
                <div
                  className="agi-tile"
                  style={{
                    transform: `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) rotate(${rot.toFixed(1)}deg) scale(${sc.toFixed(3)})`,
                    zIndex: settled ? 2 : idx + 2,
                  }}
                >
                  <img src={photo.thumb} alt="" draggable={false} />
                </div>
              </div>
            );
          })}
        </div>
      </main>

      {/* 底部：长按汇聚胶囊按钮 + 苹果极简数据条 */}
      <footer className="agi-foot">
        <button
          type="button"
          className={`agi-cta${isGathering ? ' is-holding' : ''}${settled ? ' is-settled' : ''}`}
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onPointerLeave={() => {
            if (holding && !settled) handlePointerUp();
          }}
          onContextMenu={(e) => e.preventDefault()}
        >
          {!settled && (
            <span
              className="agi-cta-fill"
              aria-hidden="true"
              style={{ transform: `scaleX(${progress})` }}
            />
          )}
          <span className="agi-cta-label">
            {settled ? (
              <>
                查看全部 {displayTotal} 张照片
                <ChevronRight size={17} strokeWidth={2.4} />
              </>
            ) : isGathering ? (
              '正在汇聚照片…'
            ) : (
              '按住汇聚全部照片'
            )}
          </span>
        </button>

        <div className="agi-stats" aria-live="polite">
          {!settled ? (
            <>
              <div className="agi-stat-line">
                <span className="agi-chip">
                  <Users size={13} strokeWidth={2.2} />
                  {Math.max(1, memberCount)} 位家人
                </span>
                <span className="agi-stat-muted">共拍了</span>
                <span className="agi-chip">
                  <Images size={13} strokeWidth={2.2} />
                  {displayTotal}
                </span>
              </div>
              <div className="agi-stat-line">
                <span className="agi-chip is-num">{shownCount}</span>
                <span className="agi-stat-muted">张已收录进家庭相册</span>
              </div>
            </>
          ) : (
            <>
              <div className="agi-stat-line is-fade-in">
                <span className="agi-chip">
                  <Images size={13} strokeWidth={2.2} />
                  {displayTotal}
                </span>
                <span className="agi-stat-muted">张珍贵瞬间 ·</span>
                <span className="agi-chip">
                  <Users size={13} strokeWidth={2.2} />
                  {Math.max(1, memberCount)} 位家人
                </span>
              </div>
              <div className="agi-stat-line is-fade-in">
                <span className="agi-stat-muted">已全部汇聚完成，轻点上方进入相册</span>
              </div>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
