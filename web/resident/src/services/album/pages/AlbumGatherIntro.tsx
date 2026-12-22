import { ChevronLeft, ChevronRight, Images, Users } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Photo } from '../api';
import './album-gather-intro.css';

interface ScatterSlot {
  /** 散落初始偏移（相对中心 px，还原视频 00:00 大跨度有机分布） */
  sx: number;
  sy: number;
  /** 散落初始旋转角度 */
  srot: number;
  /** 散落初始尺寸缩放（视频中散落照片大小错落有致） */
  sscale: number;
  /** 3×3 九宫格目标位置（82px 格 + 6px 间距 = 88px 步长） */
  gx: number;
  gy: number;
  /** 错峰汇聚延迟 */
  delay: number;
  /** 初始依次弹入延迟 (ms) */
  enterMs: number;
}

/** 1:1 复刻视频 00:00 散落构图 → 00:06 紧凑 3×3 九宫格 */
const SLOTS: readonly ScatterSlot[] = [
  { sx: -96, sy: -102, srot: -8, sscale: 1.24, gx: -88, gy: -88, delay: 0.0, enterMs: 60 },
  { sx: 6, sy: -134, srot: 4, sscale: 0.92, gx: 0, gy: -88, delay: 0.05, enterMs: 220 },
  { sx: 92, sy: -96, srot: 9, sscale: 1.08, gx: 88, gy: -88, delay: 0.02, enterMs: 140 },
  { sx: -108, sy: 26, srot: -10, sscale: 1.04, gx: -88, gy: 0, delay: 0.09, enterMs: 300 },
  { sx: 8, sy: -8, srot: -5, sscale: 0.9, gx: 0, gy: 0, delay: 0.03, enterMs: 180 },
  { sx: 106, sy: 10, srot: 10, sscale: 1.22, gx: 88, gy: 0, delay: 0.07, enterMs: 260 },
  { sx: -48, sy: 112, srot: -7, sscale: 1.06, gx: -88, gy: 88, delay: 0.13, enterMs: 340 },
  { sx: 54, sy: 108, srot: 8, sscale: 1.02, gx: 0, gy: 88, delay: 0.11, enterMs: 380 },
  { sx: 118, sy: -26, srot: 12, sscale: 0.86, gx: 88, gy: 88, delay: 0.15, enterMs: 420 },
];

interface FlyingBurst {
  id: number;
  thumb: string;
  fx: number;
  fy: number;
  tx: number;
  ty: number;
  rot: number;
}

function easeOutBack(t: number): number {
  const c1 = 1.45;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
}

/** 1:1 复刻视频底部数字滚轮（Odometer 纵向平滑翻滚） */
function RollingNumber({ value }: { value: number }) {
  const digits = String(Math.max(0, Math.round(value))).split('');
  return (
    <span className="agi-odo" aria-label={String(value)}>
      {digits.map((ch, idx) => {
        const n = Number(ch);
        return (
          <span key={`${digits.length}-${idx}`} className="agi-odo-col">
            <span className="agi-odo-strip" style={{ transform: `translate3d(0, ${-n * 10}%, 0)` }}>
              <span>0</span>
              <span>1</span>
              <span>2</span>
              <span>3</span>
              <span>4</span>
              <span>5</span>
              <span>6</span>
              <span>7</span>
              <span>8</span>
              <span>9</span>
            </span>
          </span>
        );
      })}
    </span>
  );
}

const GATHER_MS = 1800;
const RELEASE_MS = 460;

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
  const [bursts, setBursts] = useState<FlyingBurst[]>([]);
  const [shuffleOffset, setShuffleOffset] = useState(0);

  const progressRef = useRef(0);
  const rafRef = useRef<number>(0);
  const downAtRef = useRef<number>(0);
  const burstSeqRef = useRef(0);
  const modeRef = useRef<'idle' | 'holding' | 'auto' | 'returning'>('idle');

  const displayTotal = Math.max(total, photos.length);
  const initialShown = Math.min(displayTotal, Math.min(photos.length, 9));

  // 汇聚过程中持续从外围飞入新照片贴进九宫格（1:1 复刻视频 00:02–00:05 照片飞入汇聚流）
  const activeStream = !settled && progress > 0.08 && progress < 0.94 && (holding || modeRef.current === 'auto');
  useEffect(() => {
    if (!activeStream || !photos.length) return;
    const id = window.setInterval(() => {
      const seq = ++burstSeqRef.current;
      const slot = SLOTS[seq % SLOTS.length];
      const angle = (seq * 137.5 * Math.PI) / 180;
      const radius = 155 + (seq % 3) * 28;
      const fx = Math.round(Math.cos(angle) * radius);
      const fy = Math.round(Math.sin(angle) * radius);
      const rot = ((seq % 2 === 0 ? 1 : -1) * (10 + (seq % 14)));
      const photo = photos[(seq + 3) % photos.length];

      setShuffleOffset((n) => (n + 1) % photos.length);
      setBursts((prev) => [
        ...prev.slice(-7),
        { id: seq, thumb: photo.thumb, fx, fy, tx: slot.gx, ty: slot.gy, rot },
      ]);
    }, 115);
    return () => window.clearInterval(id);
  }, [activeStream, photos]);

  // 汇聚完成后清理残留飞入切片
  useEffect(() => {
    if (!settled) return;
    const t = window.setTimeout(() => setBursts([]), 420);
    return () => window.clearTimeout(t);
  }, [settled]);

  const tilePhotos = useMemo(() => {
    if (!photos.length) return [];
    const base = settled ? 0 : shuffleOffset;
    return Array.from({ length: 9 }, (_, i) => photos[(i + base) % photos.length]);
  }, [photos, shuffleOffset, settled]);

  const miniThumbs = useMemo(() => photos.slice(0, 3).map((p) => p.thumb), [photos]);

  const daySpan = useMemo(() => {
    const days = new Set(photos.map((p) => (p.taken_at || p.uploaded_at || '').slice(0, 10)).filter(Boolean));
    return Math.max(1, days.size);
  }, [photos]);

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
      const actualDur = Math.max(160, durationMs * Math.max(0.25, dist));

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
            setBursts([]);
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
    if (heldMs < 280 || progressRef.current >= 0.86) {
      animateTo(1, 1250, 'auto');
    } else {
      animateTo(0, RELEASE_MS, 'returning');
    }
  };

  const handlePointerCancel = () => {
    if (settled) return;
    setHolding(false);
    if (progressRef.current < 0.86) {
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
            transform: `translateY(${(progress * 10).toFixed(1)}px) scale(${(1 - progress * 0.03).toFixed(3)})`,
            opacity: 1 - progress * 0.22,
          }}
        >
          Family
        </div>

        <div className="agi-stage">
          {/* 汇聚后绽放的暖杏苹果柔光晕（1:1 复刻视频 00:06） */}
          <div
            className="agi-glow"
            aria-hidden="true"
            style={{
              opacity: 0.2 + progress * 0.8,
              transform: `scale(${0.74 + progress * 0.34})`,
            }}
          />

          {/* 9 张主照片：从大跨度散落星空 → 错峰磁吸旋入 3×3 九宫格 */}
          {tilePhotos.map((photo, idx) => {
            const s = SLOTS[idx];
            const localP = Math.min(1, Math.max(0, (progress - s.delay) / (1 - s.delay)));
            const e = settled ? 1 : progress > 0.7 ? easeOutBack(localP) : easeInOutCubic(localP);
            const x = s.sx + (s.gx - s.sx) * e;
            const y = s.sy + (s.gy - s.sy) * e;
            const rot = s.srot * (1 - Math.min(1, localP));
            const sc = s.sscale + (1 - s.sscale) * Math.min(1, easeInOutCubic(localP));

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
                    zIndex: settled ? 3 : idx + 2,
                  }}
                >
                  <img src={photo.thumb} alt="" draggable={false} />
                </div>
              </div>
            );
          })}

          {/* 汇聚流：长按时外围持续飞入九宫格的新照片（1:1 复刻视频 00:03–00:05 堆叠感） */}
          {bursts.map((b) => (
            <div
              key={b.id}
              className="agi-burst"
              style={
                {
                  '--fx': `${b.fx}px`,
                  '--fy': `${b.fy}px`,
                  '--tx': `${b.tx}px`,
                  '--ty': `${b.ty}px`,
                  '--frot': `${b.rot}deg`,
                } as CSSProperties
              }
              aria-hidden="true"
            >
              <img src={b.thumb} alt="" draggable={false} />
            </div>
          ))}
        </div>
      </main>

      {/* 底部：1:1 复刻视频纯白悬浮胶囊 + 滚轮计数数据条 */}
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
          <span className="agi-cta-label">
            {settled ? (
              <>
                查看全部 {displayTotal} 张照片
                <ChevronRight size={17} strokeWidth={2.4} />
              </>
            ) : isGathering ? (
              '正在汇聚…'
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
                  {miniThumbs.length > 0 ? (
                    <span className="agi-mini-stack" aria-hidden="true">
                      {miniThumbs.slice(0, 2).map((t, i) => (
                        <img key={i} src={t} alt="" />
                      ))}
                    </span>
                  ) : (
                    <Images size={13} strokeWidth={2.2} />
                  )}
                  {displayTotal}
                </span>
              </div>
              <div className="agi-stat-line">
                <span className="agi-chip is-num">
                  <RollingNumber value={shownCount} />
                </span>
                <span className="agi-stat-muted">张已汇聚进家庭相册</span>
              </div>
            </>
          ) : (
            <>
              <div className="agi-stat-line is-fade-in">
                <span className="agi-chip">
                  {miniThumbs.length > 0 ? (
                    <span className="agi-mini-stack" aria-hidden="true">
                      {miniThumbs.slice(0, 2).map((t, i) => (
                        <img key={i} src={t} alt="" />
                      ))}
                    </span>
                  ) : (
                    <Images size={13} strokeWidth={2.2} />
                  )}
                  {displayTotal}
                </span>
                <span className="agi-stat-muted">张照片 · 记录</span>
                <span className="agi-chip">{daySpan} 天</span>
              </div>
              <div className="agi-stat-line is-fade-in">
                <span className="agi-chip">
                  <Users size={13} strokeWidth={2.2} />
                  {Math.max(1, memberCount)} 位家人
                </span>
                <span className="agi-stat-muted">共享回忆，共</span>
                <span className="agi-chip">{displayTotal}</span>
              </div>
            </>
          )}
        </div>
      </footer>
    </div>
  );
}
