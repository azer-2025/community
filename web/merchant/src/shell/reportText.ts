import type { Board } from '../api/shop';
import { dayLabel, fen, hourSpan, trend } from './board';

/**
 * 经营报告：AI 店长写日报、周报。还没接模型，按周边好店的订单（api/shop.ts）套模板写；对话里的日报卡片和「经营报告」页
 * 用同一份。收银机上的流水不在里面。接上 AI 店长智能体（docs/merchant.md「经营日报」）后改成调接口。
 */

const pct = (a: number, b: number) => `${Math.round((a / Math.max(1, b)) * 100)}%`;

export function dailyReport(shop: string, b: Board): string {
  const s = b.stats;
  const now = new Date();
  const head = `【${shop} · ${now.getMonth() + 1}月${now.getDate()}日经营日报】`;
  if (!s.orders && !s.cancelled) return [head, '', '今天周边好店还没有订单。'].join('\n');
  const vs = trend(s.vs_yesterday);
  const wait = s.accept_minutes === null ? '' : `平均 ${s.accept_minutes} 分钟接单。`;
  const lines = [
    head,
    '',
    `一、接单：${s.orders} 单${vs ? `，${vs}` : ''}；取消 ${s.cancelled} 单。${wait}`,
    `二、收入：${fen(s.revenue_fen)}，客单价 ${fen(s.avg_fen)}。`,
  ];
  if (s.top.length) lines.push(`三、热销：${s.top.map((t) => `${t.name} ${t.qty} 份`).join('、')}。`);
  if (s.peak_hour !== null)
    lines.push(
      `四、时段：${hourSpan(s.peak_hour)} 最忙；送货上门 ${s.delivery} 单，占 ${pct(s.delivery, s.orders)}。`,
      `五、明天：${s.top[0]?.name ?? '热销品'}多备两成，高峰前 30 分钟把人手排满。`,
    );
  lines.push('', '（按周边好店的订单算，收银机上的流水不在里面）');
  return lines.join('\n');
}

export function weeklyReport(shop: string, b: Board): string {
  const total = b.week.reduce((n, x) => n + x.orders, 0);
  const revenue = b.week.reduce((n, x) => n + x.revenue_fen, 0);
  const best = [...b.week].sort((x, y) => y.orders - x.orders)[0];
  const worst = [...b.week].sort((x, y) => x.orders - y.orders)[0];
  return [
    `【${shop} · 近 7 天经营周报】`,
    '',
    `一、接单：${total} 单，日均 ${Math.round(total / b.week.length)} 单。`,
    `二、收入：${fen(revenue)}，日均 ${fen(revenue / b.week.length)}。`,
    `三、最好的一天 ${dayLabel(best.day)}（${best.orders} 单），最差的一天 ${dayLabel(worst.day)}（${worst.orders} 单）。`,
    `四、建议：生意差的那几天发一条朋友圈或小红书，用 AI 营销一次出 3 稿。`,
    '',
    '（按周边好店的订单算，收银机上的流水不在里面）',
  ].join('\n');
}
