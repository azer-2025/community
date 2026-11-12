import { Cctv, DoorOpen, Flame, type LucideIcon, Wind } from 'lucide-react';
import type { DeviceKind, Level } from './api';

const ICON: Record<DeviceKind, LucideIcon> = { camera: Cctv, gas: Flame, smoke: Wind, door: DoorOpen };

/** 设备图标：圆角方块里一个图标，按设备类型配色 */
export function DeviceIcon({ kind, size = 40 }: { kind: DeviceKind; size?: number }) {
  const Icon = ICON[kind];
  return (
    <i className={`sc-dev-ic ${kind}`} style={{ width: size, height: size }}>
      <Icon size={size * 0.5} strokeWidth={1.9} />
    </i>
  );
}

export const LEVEL_TONE: Record<Level, 'gray' | 'orange' | 'red'> = { info: 'gray', warn: 'orange', danger: 'red' };
