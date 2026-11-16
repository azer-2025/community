/** 分类、节日、入口的 emoji 和颜色（D-145 浅色方块 emoji） */
export const CAT_LOOK: Record<string, { emoji: string; color: string }> = {
  veg: { emoji: '🥬', color: '#34c759' },
  fruit: { emoji: '🍎', color: '#ff3b30' },
  meat: { emoji: '🥩', color: '#e5484d' },
  egg_milk: { emoji: '🥚', color: '#d4a373' },
  grain_oil: { emoji: '🍚', color: '#b08968' },
};

export const FEST_LOOK: Record<string, { emoji: string; color: string }> = {
  newyear: { emoji: '🎉', color: '#ff9500' },
  spring: { emoji: '🧧', color: '#e5484d' },
  lantern: { emoji: '🏮', color: '#ff3b30' },
  dragon: { emoji: '🎋', color: '#34c759' },
  moon: { emoji: '🥮', color: '#c8902e' },
};

export const ENTRIES = [
  { to: 'daily', name: '每日优选', sub: '今天订 明天取', emoji: '🥬', color: '#34c759' },
  { to: 'origin', name: '产地溯源', sub: '查得到从哪来', emoji: '🌾', color: '#2f9e6b' },
  { to: 'group', name: '拼团接龙', sub: '邻居一起团', emoji: '🤝', color: '#ff8a3d' },
  { to: 'gift', name: '节日礼盒', sub: '元旦春节年货', emoji: '🎁', color: '#e5484d' },
] as const;

/** 订单状态的颜色 */
export const ORDER_TONE: Record<string, string> = {
  booked: 'blue',
  arrived: 'orange',
  picked: 'green',
  cancelled: 'gray',
};
