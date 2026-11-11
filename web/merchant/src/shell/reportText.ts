import type { DemoData } from './demo';
import { yuan } from './ui';

/**
 * 经营报告：AI 店长写日报、周报。还没接模型，按接单演示数据套模板写；对话里的日报卡片和「经营报告」页用同一份。
 * 接上 AI 店长智能体（docs/merchant.md「经营日报」）后改成调接口。
 */

const pct = (a: number, b: number) => `${Math.round((a / Math.max(1, b)) * 100)}%`;

export function dailyReport(shop: string, d: DemoData): string {
  const s = d.stats;
  const now = new Date();
  const top = s.top.map((t) => `${t.name} ${t.qty} 份`).join('、');
  const trend = s.vsYesterday >= 0 ? `比昨天多 ${s.vsYesterday}%` : `比昨天少 ${-s.vsYesterday}%`;
  return [
    `【${shop} · ${now.getMonth() + 1}月${now.getDate()}日经营日报】`,
    '',
    `一、接单：${s.orders} 单，${trend}；取消 ${s.cancelled} 单。平均 ${s.acceptMinutes} 分钟接单。`,
    `二、收入：${yuan(s.revenue)}，客单价 ${yuan(s.avg)}。`,
    `三、热销：${top}。`,
    `四、时段：${s.peakHour}:00–${s.peakHour + 1}:00 最忙；送货上门 ${s.delivery} 单，占 ${pct(s.delivery, s.orders)}。`,
    `五、明天：${s.top[0]?.name ?? '热销品'}多备两成，高峰前 30 分钟把人手排满。`,
  ].join('\n');
}

export function weeklyReport(shop: string, d: DemoData): string {
  const total = d.week.reduce((n, x) => n + x.orders, 0);
  const revenue = d.week.reduce((n, x) => n + x.revenue, 0);
  const best = [...d.week].sort((a, b) => b.orders - a.orders)[0];
  const worst = [...d.week].sort((a, b) => a.orders - b.orders)[0];
  return [
    `【${shop} · 近 7 天经营周报】`,
    '',
    `一、接单：${total} 单，日均 ${Math.round(total / d.week.length)} 单。`,
    `二、收入：${yuan(revenue)}，日均 ${yuan(Math.round(revenue / d.week.length))}。`,
    `三、最好的一天 ${best.day}（${best.orders} 单），最差的一天 ${worst.day}（${worst.orders} 单）。`,
    `四、建议：生意差的那几天发一条朋友圈或小红书，用 AI 营销一次出 3 稿。`,
  ].join('\n');
}
