/**
 * 接单演示数据：居民在居民端「周边好店」下单还没做（docs/merchant.md 二期），中台没有商户订单接口。
 * 先按本店的真实商品和价格（营销内容的 meta 接口，店长能看）在手机上生成一份，种子是商户编号 + 今天的日期，
 * 同一天打开多少次都一样。页面上凡是用到这里的数都标「演示数据」；接上真订单后整个文件删掉，换成接口。
 */

export interface DemoItem {
  name: string;
  qty: number;
  /** 单价，元 */
  price: number;
}

export type OrderStatus = 'new' | 'making' | 'ready' | 'done' | 'cancelled';

export interface DemoOrder {
  id: number;
  no: string;
  at: Date;
  items: DemoItem[];
  amount: number;
  mode: '到店自提' | '送货上门';
  status: OrderStatus;
  /** 居民：楼栋 + 手机尾号，不显示姓名 */
  who: string;
  note: string;
}

export const ORDER_STATUS: Record<OrderStatus, string> = {
  new: '待接单',
  making: '备货中',
  ready: '待取货',
  done: '已完成',
  cancelled: '已取消',
};

export interface DayStat {
  /** 「11/5」 */
  day: string;
  orders: number;
  revenue: number;
}

export interface DemoData {
  orders: DemoOrder[];
  /** 最近 7 天（最后一天是今天），今天的按上面的订单算 */
  week: DayStat[];
  stats: {
    orders: number;
    revenue: number;
    avg: number;
    cancelled: number;
    delivery: number;
    /** 接单平均用了几分钟 */
    acceptMinutes: number;
    peakHour: number;
    top: { name: string; qty: number; revenue: number }[];
    /** 和昨天比，订单数涨跌（%） */
    vsYesterday: number;
  };
}

/** 没拿到本店商品时（店员看不了商品）按经营类别给一份 */
const FALLBACK: Record<string, [string, number][]> = {
  餐饮: [
    ['热干面', 7],
    ['豆皮', 8],
    ['蛋酒', 5],
    ['面窝', 1.5],
  ],
  生鲜: [
    ['青菜', 2],
    ['土鸡蛋（10 个）', 15],
    ['洪湖莲藕', 9.9],
    ['砂糖橘', 5],
  ],
  理发美容: [
    ['男士剪发', 25],
    ['学生剪发', 15],
    ['洗剪吹', 38],
  ],
};
const GENERIC: [string, number][] = [
  ['招牌商品', 12],
  ['热销商品', 8],
  ['日常商品', 5],
];

/** 可复现的随机数（mulberry32） */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BUILDINGS = ['1 栋', '2 栋', '3 栋', '5 栋', '6 栋', '8 栋'];
const NOTES = ['', '', '', '少放辣', '放门口就行', '多给一双筷子', '要发票', ''];

/** 「06:00–13:00」→ 当天开门、打烊的分钟数；写法认不出来时返回 null */
function parseHours(hours: string): [number, number] | null {
  const m = /(\d{1,2}):(\d{2})\s*[–—~\-至到]\s*(\d{1,2}):(\d{2})/.exec(hours);
  if (!m) return null;
  const [open, close] = [Number(m[1]) * 60 + Number(m[2]), Number(m[3]) * 60 + Number(m[4])];
  return close > open ? [open, close] : null;
}

/**
 * storeHours 是门店营业时间：订单落在今天开门以后、打烊以前（最多往前 6 小时）。
 * 还没开门、刚开门不到 1 小时，或者营业时间认不出来，就按「现在往前 6 小时」撒。
 */
export function buildDemo(
  merchantId: number,
  category: string,
  products: [string, number][] | null,
  storeHours = '',
): DemoData {
  const goods = products?.length ? products : (FALLBACK[category] ?? GENERIC);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const span = parseHours(storeHours);
  const end = span ? Math.min(nowMin, span[1]) : nowMin;
  const start = span ? Math.max(span[0], end - 360) : end - 360;
  // 窗口：最后一单离现在 lag 分钟，窗口长 width 分钟
  const [lag, width] = end - start >= 60 ? [nowMin - end, end - start] : [0, 360];
  const today = `${now.getFullYear()}${now.getMonth() + 1}${now.getDate()}`;
  const r = rng(merchantId * 100003 + Number(today));
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];

  // 今天的订单：在营业窗口里撒开，越靠后越密；离现在近的几单还在处理
  const count = Math.max(8, Math.round((22 + Math.floor(r() * 10)) * Math.min(1, width / 360)));
  const orders: DemoOrder[] = [];
  for (let i = 0; i < count; i += 1) {
    const minutesAgo = lag + Math.round(r() ** 1.6 * (width - 2)) + 2;
    const at = new Date(now.getTime() - minutesAgo * 60_000);
    const lines = 1 + Math.floor(r() * 3);
    const items: DemoItem[] = [];
    for (let k = 0; k < lines; k += 1) {
      const [name, price] = pick(goods);
      const had = items.find((x) => x.name === name);
      if (had) had.qty += 1;
      else items.push({ name, qty: 1 + Math.floor(r() * 2), price });
    }
    const amount = Math.round(items.reduce((s, x) => s + x.qty * x.price, 0) * 100) / 100;
    let status: OrderStatus = 'done';
    if (minutesAgo <= 6) status = 'new';
    else if (minutesAgo <= 18) status = 'making';
    else if (minutesAgo <= 30) status = 'ready';
    else if (r() < 0.05) status = 'cancelled';
    orders.push({
      id: i + 1,
      no: '',
      at,
      items,
      amount,
      mode: r() < 0.35 ? '送货上门' : '到店自提',
      status,
      who: `${pick(BUILDINGS)} · 尾号 ${String(1000 + Math.floor(r() * 9000))}`,
      note: pick(NOTES),
    });
  }
  // 至少有一单待接单，演示时看得到「接单」按钮
  orders.sort((a, b) => b.at.getTime() - a.at.getTime());
  if (!orders.some((o) => o.status === 'new')) orders[0].status = 'new';
  // 今天第几单：按下单时间排，最早的是 1 号
  orders.forEach((o, i) => {
    o.no = `${count - i} 号`;
  });

  const valid = orders.filter((o) => o.status !== 'cancelled');
  const revenue = Math.round(valid.reduce((s, o) => s + o.amount, 0) * 100) / 100;
  const byName = new Map<string, { qty: number; revenue: number }>();
  for (const o of valid)
    for (const x of o.items) {
      const v = byName.get(x.name) ?? { qty: 0, revenue: 0 };
      v.qty += x.qty;
      v.revenue += x.qty * x.price;
      byName.set(x.name, v);
    }
  const top = [...byName.entries()]
    .map(([name, v]) => ({ name, qty: v.qty, revenue: Math.round(v.revenue * 100) / 100 }))
    .sort((a, b) => b.qty - a.qty)
    .slice(0, 3);
  const hours = new Map<number, number>();
  for (const o of valid) hours.set(o.at.getHours(), (hours.get(o.at.getHours()) ?? 0) + 1);
  const peakHour = [...hours.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? now.getHours();

  const week: DayStat[] = [];
  for (let d = 6; d >= 1; d -= 1) {
    const day = new Date(now.getTime() - d * 86_400_000);
    const n = Math.round(valid.length * (0.75 + r() * 0.5));
    week.push({
      day: `${day.getMonth() + 1}/${day.getDate()}`,
      orders: n,
      revenue: Math.round((revenue / Math.max(1, valid.length)) * n),
    });
  }
  week.push({ day: `${now.getMonth() + 1}/${now.getDate()}`, orders: valid.length, revenue: Math.round(revenue) });
  const yesterday = week[5].orders;

  return {
    orders,
    week,
    stats: {
      orders: valid.length,
      revenue,
      avg: valid.length ? Math.round((revenue / valid.length) * 10) / 10 : 0,
      cancelled: orders.length - valid.length,
      delivery: valid.filter((o) => o.mode === '送货上门').length,
      acceptMinutes: Math.round((1.5 + r() * 2) * 10) / 10,
      peakHour,
      top,
      vsYesterday: yesterday ? Math.round(((valid.length - yesterday) / yesterday) * 100) : 0,
    },
  };
}
