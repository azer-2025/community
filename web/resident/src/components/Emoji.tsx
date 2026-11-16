import type { CSSProperties } from 'react';

/**
 * 彩色 emoji 图标（D-145）：居民端的分类、入口、说明、数据卡这些「看图认事」的图标一律用它；
 * 返回、关闭、加号、搜索、按钮里的动作图标这些操作图标仍用 lucide 线条图标。
 * 给 tile 时放进浅色圆角方块（边长 tile 像素），方块底色是 color 的 12% 淡色；不给 tile 就是一个裸 emoji。
 */
export function Emoji({
  e,
  size = 22,
  tile,
  color,
  className = '',
  style,
}: {
  e: string;
  /** emoji 字号 */
  size?: number;
  /** 浅色圆角方块的边长；不给就不画方块 */
  tile?: number;
  /** 方块底色取这个颜色的淡色，默认灰 */
  color?: string;
  className?: string;
  style?: CSSProperties;
}) {
  const vars = { '--es': `${size}px`, ...(tile ? { '--et': `${tile}px` } : {}), ...(color ? { '--c': color } : {}) };
  return (
    <span
      className={`emo${tile ? ' emo-tile' : ''} ${className}`}
      style={{ ...vars, ...style } as CSSProperties}
      aria-hidden
    >
      {e}
    </span>
  );
}
