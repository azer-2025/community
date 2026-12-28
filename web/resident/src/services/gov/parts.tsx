import type { CSSProperties, ReactNode } from 'react';
import { AppleChipGroup } from '../../components';
import type { Status } from './api';

/** 社区治理（D-147）各页共用：分类的 emoji 和颜色、时间写法、分段切换、浅色方块。 */

export interface Look {
  emoji: string;
  color: string;
}

/** 报事分类（rules.CATEGORIES） */
export const CATEGORY_LOOK: Record<string, Look> = {
  light: { emoji: '💡', color: '#f5a623' },
  road: { emoji: '🚧', color: '#ff8a3d' },
  garbage: { emoji: '🗑️', color: '#34c759' },
  parking: { emoji: '🚗', color: '#3370ff' },
  noise: { emoji: '🔊', color: '#af52de' },
  green: { emoji: '🌳', color: '#20a35a' },
  facility: { emoji: '🪑', color: '#a2653a' },
  safety: { emoji: '⚠️', color: '#ff3b30' },
  other: { emoji: '📌', color: '#8e8e93' },
};

/** 志愿活动类别（rules.VOLUNTEER_KINDS） */
export const KIND_LOOK: Record<string, Look> = {
  clean: { emoji: '🧹', color: '#34c759' },
  elder: { emoji: '👵', color: '#ff8a3d' },
  civil: { emoji: '🚩', color: '#ff3b30' },
  help: { emoji: '🤝', color: '#3370ff' },
  kids: { emoji: '🧒', color: '#f5a623' },
  safety: { emoji: '🔦', color: '#5856d6' },
};

/** 志愿徽章（rules.BADGES） */
export const BADGE_EMOJI: Record<string, string> = {
  first: '🎖️',
  regular: '🏅',
  clean: '🌿',
  elder: '💖',
  kids: '🧸',
  safety: '🛡️',
};

export const STATUS_TONE: Record<Status, string> = {
  submitted: 'orange',
  accepted: 'blue',
  processing: 'blue',
  done: 'green',
};

/** 骨架屏的固定 key（骨架个数固定，不用下标当 key） */
export const SK_KEYS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];

export const STEPS: Status[] = ['submitted', 'accepted', 'processing', 'done'];

export const lookOf = (map: Record<string, Look>, key: string): Look => map[key] ?? { emoji: '📌', color: '#8e8e93' };

/** 浅色底：color 的 12% 淡色写进 --c，样式里用 color-mix 取 */
export const tint = (color: string) => ({ '--c': color }) as CSSProperties;

const CN = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 拆开：月、日、周几、几点（北京时间） */
export function timeParts(iso: string) {
  const p = Object.fromEntries(CN.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { month: p.month, day: p.day, weekday: p.weekday, time: `${p.hour}:${p.minute}` };
}

/** 「11月19日 周三 19:00」 */
export function whenText(iso: string) {
  const p = timeParts(iso);
  return `${p.month}月${p.day}日 ${p.weekday} ${p.time}`;
}

/** 「09:00–11:00」 */
export function spanText(start: string, end: string) {
  return `${timeParts(start).time}–${timeParts(end).time}`;
}

/** 多久以前：刚刚、5 分钟前、3 小时前、2 天前，再早写日期 */
export function agoText(iso: string) {
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return '刚刚';
  if (min < 60) return `${min} 分钟前`;
  if (min < 60 * 24) return `${Math.floor(min / 60)} 小时前`;
  if (min < 60 * 24 * 7) return `${Math.floor(min / 60 / 24)} 天前`;
  const p = timeParts(iso);
  return `${p.month}月${p.day}日`;
}

/** 浅色方块里的 emoji（头卡、入口用；列表行用公共组件 Emoji） */
export function Emo({ e, className = '' }: { e: string; className?: string }) {
  return (
    <span className={`gv-emo ${className}`} aria-hidden>
      {e}
    </span>
  );
}

/** 分段切换（iOS 26 液态玻璃滑动胶囊） */
export function Seg<T extends string>({
  value,
  items,
  onChange,
}: {
  value: T;
  items: [T, ReactNode][];
  onChange: (v: T) => void;
}) {
  return (
    <AppleChipGroup<T>
      options={items.map(([k, label]) => ({ value: k, label }))}
      value={value}
      onChange={onChange}
      variant="track"
      fullWidth
    />
  );
}
