import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';

/**
 * 1:1 复刻参考视频的录音带式波形与伴随卡片：
 * - 粗壮鲜红竖条（#f51a0f，宽 6px、间距 4.5px、最高 96px）从屏幕中偏右的笔尖点逐根生出，
 *   整体如真实录音带般匀速向左滑行并滚出屏幕左边缘；
 * - 4 个内容元素（2 张极浅灰无阴影便签卡 + 2 行无底色纯白勾选待办）按固定间距锚定在波形带上，
 *   随波形同速向左平滑移动，永不重叠；
 * - 周期约 6.4s，末尾轻柔淡出、停顿 0.35s 后重新录出下一段。
 */

const BAR_STEP = 10.5; // 6px 宽 + 4.5px 间距
const TAPE_BARS = 54;
const CYCLE_SEC = 6.4;
const RECORD_SEC = 5.4; // 0..5.4s 持续录出并左移，5.4..5.95s 淡出，5.95..6.4s 留白重启

// 预计算自然起伏的语音包络高度（0.08..1.0），复刻视频饱满有节奏的竖条形态
const BAR_HEIGHTS: number[] = Array.from({ length: TAPE_BARS }, (_, i) => {
  const pulse =
    0.5 + 0.34 * Math.sin(i * 0.72 + 0.4) + 0.26 * Math.sin(i * 1.48 - 0.8) + 0.18 * Math.cos(i * 0.33 + 1.2);
  // 偶尔出现语音停顿低谷与高波峰
  const syllabic = i % 7 === 0 ? 0.24 : i % 5 === 2 ? 0.96 : 1;
  return Math.max(0.11, Math.min(1, pulse * syllabic));
});

interface TapeAnnotation {
  id: string;
  slot: 'top' | 'bottom';
  kind: 'note' | 'todo' | 'done';
  title: string;
  desc?: string;
  /** 锚定在录音带上的第几根竖条位置（间距 >= 12 根，即 >= 126px，彻底杜绝重叠） */
  barIndex: number;
}

const ANNOTATIONS: TapeAnnotation[] = [
  {
    id: 'repair',
    slot: 'top',
    kind: 'note',
    title: '报事报修',
    desc: '主卧床头开关接触不良，已自动派单维修',
    barIndex: 5,
  },
  {
    id: 'bp',
    slot: 'bottom',
    kind: 'todo',
    title: '明天 15:00 陪爸妈复查血压',
    barIndex: 18,
  },
  {
    id: 'bill',
    slot: 'top',
    kind: 'done',
    title: '3 月物业费已缴清',
    barIndex: 31,
  },
  {
    id: 'plan',
    slot: 'bottom',
    kind: 'note',
    title: '家庭周末规划',
    desc: '周六上午去东湖赏花野餐，提前备好防晒',
    barIndex: 42,
  },
];

export function VoiceWaveHero() {
  const stageRef = useRef<HTMLDivElement>(null);
  const tapeRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const noteRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const stageEl = stageRef.current;
    const tapeEl = tapeRef.current;
    if (!stageEl || !tapeEl) return;

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      const stageW = stageEl.clientWidth || 360;
      const headX = stageW * 0.64;
      const shownBars = 22;
      tapeEl.style.opacity = '1';
      tapeEl.style.transform = `translate3d(${(headX - shownBars * BAR_STEP).toFixed(1)}px, 0, 0)`;
      barRefs.current.forEach((el, i) => {
        if (!el) return;
        const visible = i < shownBars;
        el.style.opacity = visible ? '1' : '0';
        el.style.transform = `scaleY(${(visible ? BAR_HEIGHTS[i] : 0.08).toFixed(3)})`;
      });
      noteRefs.current.forEach((el, idx) => {
        if (!el) return;
        el.style.opacity = idx < 2 ? '1' : '0';
        el.style.transform = 'scale(1)';
      });
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = ((now - start) / 1000) % CYCLE_SEC;
      const stageW = stageEl.clientWidth || 360;
      // 波形笔尖固定在屏幕约 63% 处（与视频一致：左侧满满流淌，右侧大面积留白）
      const headX = stageW * 0.63;

      if (elapsed > RECORD_SEC + 0.55) {
        // 留白停顿阶段
        tapeEl.style.opacity = '0';
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      // 5.4s..5.95s 整体柔滑淡出
      const fadeOut = elapsed > RECORD_SEC ? Math.max(0, 1 - (elapsed - RECORD_SEC) / 0.55) : 1;
      const fadeIn = elapsed < 0.12 ? elapsed / 0.12 : 1;
      tapeEl.style.opacity = (fadeOut * fadeIn).toFixed(3);

      // 连续生长的已录制竖条数（从 0 匀速涨到 TAPE_BARS）
      const progress = Math.min(1, elapsed / RECORD_SEC);
      const headBar = progress * TAPE_BARS;

      // 整个录音带容器向左平移，使当前笔尖始终位于 headX
      const tapeX = headX - headBar * BAR_STEP;
      tapeEl.style.transform = `translate3d(${tapeX.toFixed(2)}px, 0, 0)`;

      // 更新每根竖条：刚在笔尖生出时从小红点弹性舒展到目标高度
      for (let i = 0; i < TAPE_BARS; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        const age = headBar - i;
        if (age <= -0.15) {
          el.style.opacity = '0';
          el.style.transform = 'scaleY(0.06)';
        } else if (age < 2.2) {
          const grow = Math.max(0, Math.min(1, (age + 0.15) / 2.35));
          // 模拟右侧笔尖先出圆点再长高
          const eased = grow * grow * (3 - 2 * grow);
          const h = 0.065 + (BAR_HEIGHTS[i] - 0.065) * eased;
          el.style.opacity = Math.min(1, grow * 2.2).toFixed(3);
          el.style.transform = `scaleY(${h.toFixed(3)})`;
        } else {
          // 已录出的竖条保持稳定饱满形态，仅带极微弱呼吸感
          const breath = 1 + 0.03 * Math.sin(elapsed * 4.5 + i * 0.6);
          const h = Math.min(1, BAR_HEIGHTS[i] * breath);
          el.style.opacity = '1';
          el.style.transform = `scaleY(${h.toFixed(3)})`;
        }
      }

      // 更新 4 个锚定在录音带上的便签卡/待办项：随录音带同速左移，出现时轻弹缩放
      for (let idx = 0; idx < ANNOTATIONS.length; idx++) {
        const el = noteRefs.current[idx];
        const ann = ANNOTATIONS[idx];
        if (!el) continue;
        const age = headBar - ann.barIndex;
        if (age <= 0) {
          el.style.opacity = '0';
          el.style.transform = 'translate3d(0, 6px, 0) scale(0.9)';
        } else if (age < 3.2) {
          const t = age / 3.2;
          const easeOut = 1 - (1 - t) ** 3;
          const yShift = (1 - easeOut) * (ann.slot === 'top' ? 8 : -8);
          const sc = 0.9 + 0.1 * easeOut;
          el.style.opacity = Math.min(1, t * 1.4).toFixed(3);
          el.style.transform = `translate3d(0, ${yShift.toFixed(1)}px, 0) scale(${sc.toFixed(3)})`;
        } else {
          el.style.opacity = '1';
          el.style.transform = 'translate3d(0, 0, 0) scale(1)';
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <div ref={stageRef} className="bd-wave-stage" aria-hidden="true">
      <div ref={tapeRef} className="bd-wave-tape">
        {/* 上轨：便签卡 / 已完成勾选行（与波形同速左移） */}
        <div className="bd-wave-lane is-top">
          {ANNOTATIONS.map((item, idx) =>
            item.slot === 'top' ? (
              <div
                key={item.id}
                ref={(node) => {
                  noteRefs.current[idx] = node;
                }}
                className={`bd-tape-ann is-${item.kind}`}
                style={{ left: `${item.barIndex * BAR_STEP}px` }}
              >
                {item.kind === 'done' ? (
                  <>
                    <span className="bd-tape-check is-done">
                      <Check size={12} strokeWidth={3.2} />
                    </span>
                    <span className="bd-tape-check-text">{item.title}</span>
                  </>
                ) : (
                  <>
                    <strong>{item.title}</strong>
                    {item.desc && <p>{item.desc}</p>}
                  </>
                )}
              </div>
            ) : null,
          )}
        </div>

        {/* 中轨：粗壮饱满的鲜红音频竖条 */}
        <div className="bd-wave-bars">
          {BAR_HEIGHTS.map((_, i) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定 54 根静态录音带竖条
              key={i}
              ref={(node) => {
                barRefs.current[i] = node;
              }}
              className="bd-wave-bar"
              style={{ left: `${i * BAR_STEP}px` }}
            />
          ))}
        </div>

        {/* 下轨：未完成待办勾选行 / 便签卡（与波形同速左移） */}
        <div className="bd-wave-lane is-bottom">
          {ANNOTATIONS.map((item, idx) =>
            item.slot === 'bottom' ? (
              <div
                key={item.id}
                ref={(node) => {
                  noteRefs.current[idx] = node;
                }}
                className={`bd-tape-ann is-${item.kind}`}
                style={{ left: `${item.barIndex * BAR_STEP}px` }}
              >
                {item.kind === 'todo' ? (
                  <>
                    <span className="bd-tape-check" />
                    <span className="bd-tape-check-text">{item.title}</span>
                  </>
                ) : (
                  <>
                    <strong>{item.title}</strong>
                    {item.desc && <p>{item.desc}</p>}
                  </>
                )}
              </div>
            ) : null,
          )}
        </div>
      </div>
    </div>
  );
}
