import { Check } from 'lucide-react';
import { useEffect, useRef } from 'react';

const BAR_COUNT = 52;
const CYCLE_SEC = 7.2;

interface WaveCard {
  id: string;
  slot: 'top' | 'bottom';
  kind: 'card' | 'todo' | 'done';
  label?: string;
  text: string;
  /** 出现时刻（占 0..1 周期比例） */
  enterAt: number;
  /** 初始水平位置（百分比） */
  startX: number;
}

const WAVE_CARDS: WaveCard[] = [
  {
    id: 'repair',
    slot: 'top',
    kind: 'card',
    label: '报事报修',
    text: '主卧床头开关已派单',
    enterAt: 0.05,
    startX: 66,
  },
  {
    id: 'bp',
    slot: 'bottom',
    kind: 'todo',
    text: '明天 15:00 陪爸妈复查血压',
    enterAt: 0.22,
    startX: 62,
  },
  {
    id: 'bill',
    slot: 'top',
    kind: 'done',
    text: '3 月物业费已缴清',
    enterAt: 0.44,
    startX: 64,
  },
  {
    id: 'plan',
    slot: 'bottom',
    kind: 'card',
    label: '家庭规划',
    text: '周末去东湖赏花野餐',
    enterAt: 0.62,
    startX: 60,
  },
];

/** 静态回退波高（prefers-reduced-motion 或首帧使用） */
function staticBarHeight(i: number): number {
  const t = i / (BAR_COUNT - 1);
  const env = Math.sin(t * Math.PI);
  const wave = 0.42 + 0.58 * Math.abs(Math.sin(i * 0.47) * Math.cos(i * 0.23));
  return Math.max(0.08, env * wave);
}

/**
 * 极简纯白苹果语音波形 Hero（1:1 复刻视频动效）：
 * 右侧小红点逐个生出 → 中段起伏的猩红音频竖条 → 向左缓缓流淌，
 * 上下交替弹出带弹簧动效的 AI 结构化卡片与勾选芯片，纯 GPU transform/opacity 60fps。
 */
export function VoiceWaveHero() {
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      barRefs.current.forEach((el, i) => {
        if (!el) return;
        el.style.transform = `scaleY(${staticBarHeight(i).toFixed(3)})`;
        el.style.opacity = '1';
      });
      cardRefs.current.forEach((el, idx) => {
        if (!el) return;
        if (idx === 0) {
          el.style.opacity = '1';
          el.style.transform = 'translate3d(-50%, 0, 0) scale(1)';
          el.style.left = '54%';
        } else if (idx === 1) {
          el.style.opacity = '1';
          el.style.transform = 'translate3d(-50%, 0, 0) scale(1)';
          el.style.left = '46%';
        } else {
          el.style.opacity = '0';
        }
      });
      return;
    }

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = (now - start) / 1000;
      const phase = (elapsed % CYCLE_SEC) / CYCLE_SEC;

      // 周期末尾 0.88..1.00 轻柔淡出再重启，复刻视频循环节奏
      const cycleFade = phase > 0.88 ? Math.max(0, 1 - (phase - 0.88) / 0.12) : phase < 0.05 ? phase / 0.05 : 1;

      // 更新 52 根猩红音频竖条（仅修改 transform / opacity，零布局回流）
      for (let i = 0; i < BAR_COUNT; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        const x = i / (BAR_COUNT - 1); // 0 = 最左, 1 = 最右
        // 从右向左推进的语音能量包络
        const head = Math.min(1.12, phase * 1.45);
        const distFromRight = 1 - x;
        const revealed = Math.max(0, Math.min(1, (head - distFromRight * 0.85) * 4.5));

        // 左侧柔和收束，右侧呈新生小红点
        const edgeEnv = Math.sin(Math.min(1, x / 0.92) * Math.PI);
        const rightDotZone = x > 0.8 ? Math.max(0.08, (1 - x) / 0.2) : 1;

        // 复合音频波形，随时间向左流动
        const tWave = elapsed * 3.1 + i * 0.36;
        const harmonic =
          0.46 +
          0.32 * Math.sin(tWave) +
          0.22 * Math.sin(tWave * 1.73 + 1.1) +
          0.16 * Math.cos(tWave * 0.62 - i * 0.18);

        const rawScale = Math.max(0.075, Math.min(1, harmonic * edgeEnv * rightDotZone * revealed));
        const finalScale = 0.075 + (rawScale - 0.075) * cycleFade;
        el.style.transform = `scaleY(${finalScale.toFixed(3)})`;
        el.style.opacity = (0.28 + 0.72 * revealed * cycleFade).toFixed(3);
      }

      // 更新上下交替弹出的 AI 结构化卡片与勾选芯片
      for (let idx = 0; idx < WAVE_CARDS.length; idx++) {
        const el = cardRefs.current[idx];
        const item = WAVE_CARDS[idx];
        if (!el) continue;

        const local = phase - item.enterAt;
        const life = 0.34; // 每张卡片在舞台上停留并向左漂移的周期时长
        if (local < 0 || local > life) {
          el.style.opacity = '0';
          el.style.transform = 'translate3d(-50%, 6px, 0) scale(0.86)';
          continue;
        }

        const p = local / life; // 0..1
        // 弹簧进场（前 18%）+ 末尾优雅淡出（后 20%）
        let scale = 1;
        let opacity = 1;
        let yOffset = 0;
        if (p < 0.18) {
          const t = p / 0.18;
          // 轻回弹曲线
          const easeOutBack = 1 + 2.1 * (t - 1) ** 3 + 1.1 * (t - 1) ** 2;
          scale = 0.84 + 0.16 * easeOutBack;
          opacity = Math.min(1, t * 1.35);
          yOffset = (1 - t) * (item.slot === 'top' ? 10 : -10);
        } else if (p > 0.78) {
          const t = (p - 0.78) / 0.22;
          opacity = Math.max(0, 1 - t);
          scale = 1 - 0.06 * t;
        }

        // 伴随波形缓慢向左漂移
        const driftX = item.startX - p * 34;
        el.style.left = `${driftX.toFixed(2)}%`;
        el.style.opacity = (opacity * cycleFade).toFixed(3);
        el.style.transform = `translate3d(-50%, ${yOffset.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <div className="bd-wave-stage" aria-hidden="true">
      {/* 上半区：AI 卡片 / 已完成芯片 */}
      <div className="bd-wave-lane is-top">
        {WAVE_CARDS.map((item, idx) =>
          item.slot === 'top' ? (
            <div
              key={item.id}
              ref={(node) => {
                cardRefs.current[idx] = node;
              }}
              className={`bd-wave-chip is-${item.kind}`}
            >
              {item.kind === 'done' ? (
                <span className="bd-wave-check is-done">
                  <Check size={11} strokeWidth={3.2} />
                </span>
              ) : (
                <span className="bd-wave-dot" />
              )}
              <span className="bd-wave-chip-body">
                {item.label && <small>{item.label}</small>}
                <span>{item.text}</span>
              </span>
            </div>
          ) : null,
        )}
      </div>

      {/* 中央猩红音频波形轨道 */}
      <div className="bd-wave-track">
        {Array.from({ length: BAR_COUNT }, (_, i) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定 52 根静态音频波形竖条
            key={i}
            ref={(node) => {
              barRefs.current[i] = node;
            }}
            className="bd-wave-bar"
          />
        ))}
      </div>

      {/* 下半区：待办勾选芯片 / 家庭规划卡片 */}
      <div className="bd-wave-lane is-bottom">
        {WAVE_CARDS.map((item, idx) =>
          item.slot === 'bottom' ? (
            <div
              key={item.id}
              ref={(node) => {
                cardRefs.current[idx] = node;
              }}
              className={`bd-wave-chip is-${item.kind}`}
            >
              {item.kind === 'todo' ? <span className="bd-wave-check" /> : <span className="bd-wave-dot" />}
              <span className="bd-wave-chip-body">
                {item.label && <small>{item.label}</small>}
                <span>{item.text}</span>
              </span>
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}
