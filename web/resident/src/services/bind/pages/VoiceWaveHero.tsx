import { Calendar, Check, Heart, Package, Sun, Wallet } from 'lucide-react';
import { useEffect, useRef } from 'react';

/**
 * 无限循环录音带式语音波形 + 苹果 iOS & Google Material You 风格微组件带：
 * - 粗壮鲜红竖条（#f51a0f，6px 宽）从屏幕中偏右笔尖处源源不断长出，永不停歇匀速向左流淌；
 * - 上下双轨交替伴随 8 个高质感 iOS / Google 微组件（便签卡、待办勾选、iOS 健康心率、
 *   Google 日历日程、已缴清勾选、Google 天气胶囊、快递取件提醒、生活记账卡），
 *   同轨间距 420px，彻底杜绝重叠，60fps 纯 GPU 无限无缝循环。
 */

const BAR_STEP = 10.5; // 6px 宽 + 4.5px 间距
const VISIBLE_BARS = 44; // 覆盖右侧笔尖到左侧屏幕外
const SPEED_PX = 58; // 每秒向左流淌像素数（舒缓耐看）
const ITEM_GAP = 210; // 相邻组件水平间距（同轨上下交替，同轨间距 = 420px）

type WidgetKind =
  | 'ios-note'
  | 'ios-todo'
  | 'ios-health'
  | 'google-cal'
  | 'ios-done'
  | 'google-weather'
  | 'ios-parcel'
  | 'ios-ledger';

interface TapeWidget {
  id: string;
  slot: 'top' | 'bottom';
  kind: WidgetKind;
  title: string;
  sub?: string;
  badge?: string;
  offsetPx: number;
}

const WIDGETS: TapeWidget[] = [
  {
    id: 'repair',
    slot: 'top',
    kind: 'ios-note',
    title: '报事报修',
    sub: '主卧床头开关接触不良，已自动派单',
    offsetPx: 0 * ITEM_GAP,
  },
  {
    id: 'bp',
    slot: 'bottom',
    kind: 'ios-todo',
    title: '明天 15:00 陪爸妈复查血压',
    offsetPx: 1 * ITEM_GAP,
  },
  {
    id: 'health',
    slot: 'top',
    kind: 'ios-health',
    title: '118/76',
    sub: 'mmHg · 血压平稳',
    badge: 'iOS 健康',
    offsetPx: 2 * ITEM_GAP,
  },
  {
    id: 'gcal',
    slot: 'bottom',
    kind: 'google-cal',
    title: '东湖家庭野餐',
    sub: '周六 09:30 · 家庭日历',
    offsetPx: 3 * ITEM_GAP,
  },
  {
    id: 'bill',
    slot: 'top',
    kind: 'ios-done',
    title: '3 月物业费已缴清',
    offsetPx: 4 * ITEM_GAP,
  },
  {
    id: 'gweather',
    slot: 'bottom',
    kind: 'google-weather',
    title: '22° 晴',
    sub: '武汉汉阳 · 空气优',
    offsetPx: 5 * ITEM_GAP,
  },
  {
    id: 'parcel',
    slot: 'top',
    kind: 'ios-parcel',
    title: '顺丰快递已到驿站',
    sub: '取件码 4-2-18',
    offsetPx: 6 * ITEM_GAP,
  },
  {
    id: 'ledger',
    slot: 'bottom',
    kind: 'ios-ledger',
    title: '生活记账 · 买菜',
    sub: '今日 -¥46.5 · 预算充裕',
    offsetPx: 7 * ITEM_GAP,
  },
];

const LOOP_W = WIDGETS.length * ITEM_GAP;

/** 确定性语音波形高度函数（支持任意正整数 idx 无限延展） */
function barHeightAt(idx: number): number {
  const n = Math.abs(idx);
  const pulse =
    0.5 + 0.34 * Math.sin(n * 0.72 + 0.4) + 0.26 * Math.sin(n * 1.48 - 0.8) + 0.18 * Math.cos(n * 0.33 + 1.2);
  const syllabic = n % 7 === 0 ? 0.24 : n % 5 === 2 ? 0.96 : 1;
  return Math.max(0.11, Math.min(1, pulse * syllabic));
}

function renderWidgetContent(item: TapeWidget) {
  switch (item.kind) {
    case 'ios-note':
      return (
        <>
          <strong>{item.title}</strong>
          {item.sub && <p>{item.sub}</p>}
        </>
      );
    case 'ios-todo':
      return (
        <>
          <span className="bd-tape-check" />
          <span className="bd-tape-check-text">{item.title}</span>
        </>
      );
    case 'ios-done':
      return (
        <>
          <span className="bd-tape-check is-done">
            <Check size={12} strokeWidth={3.2} />
          </span>
          <span className="bd-tape-check-text">{item.title}</span>
        </>
      );
    case 'ios-health':
      return (
        <>
          <span className="bd-w-ic is-health">
            <Heart size={13} fill="currentColor" strokeWidth={2} />
          </span>
          <span className="bd-w-col">
            <span className="bd-w-row">
              <b>{item.title}</b>
              <small>{item.sub}</small>
            </span>
          </span>
        </>
      );
    case 'google-cal':
      return (
        <>
          <span className="bd-g-bar" />
          <span className="bd-w-ic is-gcal">
            <Calendar size={13} strokeWidth={2.2} />
          </span>
          <span className="bd-w-col">
            <strong>{item.title}</strong>
            <small>{item.sub}</small>
          </span>
        </>
      );
    case 'google-weather':
      return (
        <>
          <span className="bd-w-ic is-gweather">
            <Sun size={14} strokeWidth={2.2} />
          </span>
          <span className="bd-w-col">
            <strong>{item.title}</strong>
            <small>{item.sub}</small>
          </span>
        </>
      );
    case 'ios-parcel':
      return (
        <>
          <span className="bd-w-ic is-parcel">
            <Package size={13} strokeWidth={2.2} />
          </span>
          <span className="bd-w-col">
            <strong>{item.title}</strong>
            <small>{item.sub}</small>
          </span>
        </>
      );
    case 'ios-ledger':
      return (
        <>
          <span className="bd-w-ic is-ledger">
            <Wallet size={13} strokeWidth={2.2} />
          </span>
          <span className="bd-w-col">
            <strong>{item.title}</strong>
            <small>{item.sub}</small>
          </span>
        </>
      );
  }
}

export function VoiceWaveHero() {
  const stageRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const widgetRefs = useRef<(HTMLDivElement | null)[]>([]);

  useEffect(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      const stageW = stageEl.clientWidth || 360;
      const headX = stageW * 0.66;
      for (let k = 0; k < VISIBLE_BARS; k++) {
        const el = barRefs.current[k];
        if (!el) continue;
        const x = headX - k * BAR_STEP;
        el.style.opacity = x >= -10 ? '1' : '0';
        el.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0) scaleY(${barHeightAt(k).toFixed(3)})`;
      }
      widgetRefs.current.forEach((el, idx) => {
        if (!el) return;
        if (idx === 0 || idx === 3) {
          el.style.opacity = '1';
          el.style.transform = `translate3d(${idx === 0 ? 48 : 112}px, 0, 0) scale(1)`;
        } else {
          el.style.opacity = '0';
        }
      });
      return;
    }

    let rafId = 0;
    const start = performance.now();
    // 初始预滚动 140px，首帧一进来就有饱满波形与首张微组件，无需空等
    const initialOffset = 140;

    const tick = (now: number) => {
      const elapsed = (now - start) / 1000;
      const stageW = stageEl.clientWidth || 360;
      const headX = stageW * 0.66;
      const scrollPx = initialOffset + elapsed * SPEED_PX;
      const headIdx = Math.floor(scrollPx / BAR_STEP);

      // 无限虚拟窗口更新 44 根猩红竖条（纯 GPU transform / opacity）
      for (let k = 0; k < VISIBLE_BARS; k++) {
        const el = barRefs.current[k];
        if (!el) continue;
        const idx = headIdx - k;
        const dist = scrollPx - idx * BAR_STEP; // 距离右端笔尖的像素距离 (>= 0)
        const x = headX - dist;

        if (x < -14) {
          el.style.opacity = '0';
          continue;
        }

        const baseH = barHeightAt(idx);
        // 刚在笔尖处生出时（dist < 24px）从小圆点弹性舒展到目标高度
        let h = baseH;
        let opacity = 1;
        if (dist < 24) {
          const grow = Math.max(0, Math.min(1, dist / 24));
          const eased = grow * grow * (3 - 2 * grow);
          h = 0.065 + (baseH - 0.065) * eased;
          opacity = Math.min(1, grow * 2.4);
        } else {
          const breath = 1 + 0.028 * Math.sin(elapsed * 4.2 + idx * 0.55);
          h = Math.min(1, baseH * breath);
        }

        el.style.opacity = opacity.toFixed(3);
        el.style.transform = `translate3d(${x.toFixed(2)}px, 0, 0) scaleY(${h.toFixed(3)})`;
      }

      // 无限循环更新 8 个 iOS & Google 微组件（严格随波形带同速左移，永不重叠）
      for (let idx = 0; idx < WIDGETS.length; idx++) {
        const el = widgetRefs.current[idx];
        const w = WIDGETS[idx];
        if (!el) continue;

        const dist = (((scrollPx - w.offsetPx) % LOOP_W) + LOOP_W) % LOOP_W;
        const x = headX - dist;

        // 离开屏幕左侧后隐藏，等待无缝回到笔尖处重生
        if (x < -250 || dist > headX + 260) {
          el.style.opacity = '0';
          continue;
        }

        let opacity = 1;
        let scale = 1;
        let yShift = 0;
        if (dist < 42) {
          const t = dist / 42;
          const easeOut = 1 - (1 - t) ** 3;
          opacity = Math.min(1, t * 1.4);
          scale = 0.88 + 0.12 * easeOut;
          yShift = (1 - easeOut) * (w.slot === 'top' ? 8 : -8);
        }

        el.style.opacity = opacity.toFixed(3);
        el.style.transform = `translate3d(${x.toFixed(2)}px, ${yShift.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  return (
    <div ref={stageRef} className="bd-wave-stage" aria-hidden="true">
      {/* 上轨：iOS 便签卡 / 健康 / 已完成勾选 / 快递取件 */}
      <div className="bd-wave-lane is-top">
        {WIDGETS.map((item, idx) =>
          item.slot === 'top' ? (
            <div
              key={item.id}
              ref={(node) => {
                widgetRefs.current[idx] = node;
              }}
              className={`bd-tape-ann is-${item.kind}`}
            >
              {renderWidgetContent(item)}
            </div>
          ) : null,
        )}
      </div>

      {/* 中轨：无限流淌的粗壮鲜红音频竖条 */}
      <div className="bd-wave-bars">
        {Array.from({ length: VISIBLE_BARS }, (_, k) => (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定 44 根虚拟窗口音频竖条
            key={k}
            ref={(node) => {
              barRefs.current[k] = node;
            }}
            className="bd-wave-bar"
          />
        ))}
      </div>

      {/* 下轨：iOS 待办 / Google 日历 / Google 天气 / 生活记账 */}
      <div className="bd-wave-lane is-bottom">
        {WIDGETS.map((item, idx) =>
          item.slot === 'bottom' ? (
            <div
              key={item.id}
              ref={(node) => {
                widgetRefs.current[idx] = node;
              }}
              className={`bd-tape-ann is-${item.kind}`}
            >
              {renderWidgetContent(item)}
            </div>
          ) : null,
        )}
      </div>
    </div>
  );
}
