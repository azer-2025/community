import type { CSSProperties } from 'react';
import { Emoji } from '../../components';

/** 每种药一个颜色和 emoji 图标，列表、今天的安排、详情里认药靠它：颜色按药名定（同一个药永远同一个色），图标按剂型 */
const HUES = ['#3370ff', '#12a594', '#7c5cff', '#f08c00', '#e5487c', '#2f9e44', '#4f5bd5', '#0c8ce9'];

function hash(text: string) {
  let h = 0;
  for (const ch of text) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return h;
}

export function hueOf(name: string) {
  return HUES[hash(name) % HUES.length];
}

export function iconOf(unit: string, route: string) {
  if (/滴/.test(route) || unit === '滴' || unit === 'ml') return '💧';
  if (unit === '喷') return '🧴';
  if (unit === '贴') return '🩹';
  if (unit === '支' || /注射/.test(route)) return '💉';
  return '💊';
}

/** 药的小方块图标：emoji 放在药的颜色淡一点的圆角方块里 */
export function MedIcon({
  name,
  unit,
  route = '',
  size = 40,
}: {
  name: string;
  unit: string;
  route?: string;
  size?: number;
}) {
  return (
    <Emoji e={iconOf(unit, route)} size={Math.round(size * 0.53)} tile={size} color={hueOf(name)} className="md-ic" />
  );
}

/** 列表进场一条一条往上浮：第 i 个晚 i 拍 */
export const stagger = (i: number) => ({ '--i': i }) as CSSProperties;

/** 名字的第一个字，做头像 */
export const initial = (name: string) => Array.from(name)[0] ?? '';
