import { Emoji } from '../../components';
import type { DeviceKind, Level } from './api';

/** 设备类型对应的 emoji 和方块底色 */
const LOOK: Record<DeviceKind, { e: string; c: string }> = {
  camera: { e: '📹', c: '#4f5bd5' },
  gas: { e: '🔥', c: '#e8710a' },
  smoke: { e: '💨', c: '#78808c' },
  door: { e: '🚪', c: '#0a9e7d' },
};

/** 设备图标：浅色圆角方块里一个彩色 emoji，按设备类型配色 */
export function DeviceIcon({ kind, size = 40 }: { kind: DeviceKind; size?: number }) {
  const { e, c } = LOOK[kind];
  return <Emoji e={e} size={Math.round(size * 0.54)} tile={size} color={c} />;
}

export const LEVEL_TONE: Record<Level, 'gray' | 'orange' | 'red'> = { info: 'gray', warn: 'orange', danger: 'red' };
