import type { Board } from '../api/shop';
import { countOf, fen, hourSpan, trend } from './board';
import type { SkillId } from './skillset';

/**
 * AI 店长的回复剧本：对话还没接 AI 店长智能体，这里按店长说的话挑一段预设回复。
 * 回复里的接单数字是居民在周边好店下的真订单（api/shop.ts）；差评还是演示数据（社区点评没做），回复里标明。
 */

export type CardKind = 'stats' | 'week' | 'report' | 'review';

export interface Reply {
  /** 正文，**加粗**，空行分段，「1. 」开头的行排成编号列表 */
  text: string;
  /** 正文后面接一张卡片：今天的数、近 7 天柱状图、日报、差评回复稿 */
  card?: CardKind;
  /** 正文后面接一张入口卡片，点了进对应页面 */
  link?: { to: string; title: string; sub: string; icon: 'marketing' | 'orders' | 'data' | 'report' | 'sales' };
}

export interface Ctx {
  shop: string;
  /** 经营类别（餐饮、生鲜……），差评回复按它写 */
  category: string;
  owner: boolean;
  board: Board;
}

function marketing(c: Ctx): Reply {
  const top = c.board.stats.top[0]?.name;
  if (!c.owner) return { text: '写营销文案要店长来做，店员账号看不到这个功能。可以请店长在「经营 → AI 营销」里生成。' };
  return {
    text:
      `可以。告诉我这次推什么（新品、活动、到货，价格和时间），我按**朋友圈、小红书、抖音脚本**各写一版，一次出 3 稿，` +
      `广告法不让用的词会标红。${top ? `\n\n今天卖得最好的是**${top}**，可以拿它当主角。` : ''}`,
    link: { to: '/marketing', title: 'AI 营销', sub: '选渠道和商品，生成 3 稿', icon: 'marketing' },
  };
}

function orders(c: Ctx): Reply {
  const b = c.board;
  const s = b.stats;
  const n = (st: string) => countOf(b, st);
  const wait = s.accept_minutes === null ? '' : `，平均 ${s.accept_minutes} 分钟接单`;
  return {
    text:
      (n('new') ? `现在有 **${n('new')} 单待接单**` : '现在**没有待接单**') +
      `、${n('making')} 单在备货、${n('ready')} 单已备好。今天一共 ${s.orders} 单${wait}。`,
    link: { to: '/orders', title: '接单管理', sub: '接单、备好、通知居民取货', icon: 'orders' },
  };
}

function analysis(c: Ctx): Reply {
  const s = c.board.stats;
  if (!s.orders)
    return {
      text: '今天周边好店还没有成交的单。可以发一条朋友圈或小红书，把招牌推一推，居民在「周边好店」就能直接下单。',
      card: 'week',
      link: { to: '/marketing', title: 'AI 营销', sub: '选渠道和商品，生成 3 稿', icon: 'marketing' },
    };
  // RichText 把每行都以「1. 」开头的段落排成编号列表，序号由列表自己编
  const top = s.top.map((t) => `1. ${t.name} 卖了 ${t.qty} 份，${fen(t.revenue_fen)}`);
  const vs = trend(s.vs_yesterday);
  const peak = s.peak_hour === null ? '' : `最忙是 **${hourSpan(s.peak_hour)}**，`;
  const tips = [
    s.peak_hour !== null && `${hourSpan(s.peak_hour)} 前把${s.top[0]?.name ?? '热销品'}多备一些`,
    s.cancelled > 0 && `取消了 ${s.cancelled} 单，可以看看是不是等太久或卖完了`,
  ].filter(Boolean);
  return {
    text:
      `看了今天周边好店的订单：\n\n` +
      `**${s.orders} 单、${fen(s.revenue_fen)}**，客单价 ${fen(s.avg_fen)}${vs ? `，${vs}` : ''}。` +
      `${peak}送货上门占 ${Math.round((s.delivery / s.orders) * 100)}%。\n\n` +
      `卖得最好的：\n\n${top.join('\n')}` +
      (tips.length ? `\n\n建议：${tips.join('；')}。` : ''),
    card: 'week',
    link: { to: '/analysis', title: '接单分析', sub: '近 7 天趋势、时段、热销', icon: 'data' },
  };
}

function report(): Reply {
  return {
    text: `今天的经营日报写好了，按周边好店的订单算的，可以直接复制发给合伙人：`,
    card: 'report',
    link: { to: '/report', title: '经营报告', sub: '日报、周报，一键复制', icon: 'report' },
  };
}

function review(c: Ctx): Reply {
  return {
    text: `有一条新差评：**「${reviewOf(c.category).quote}」**（演示数据）。我拟了一版回复，语气诚恳、说清原因、给补偿，你看看：`,
    card: 'review',
  };
}

/** 差评和回复稿：餐饮店说出餐慢，其余说等太久；补偿送今天卖得最好的那样 */
export function reviewOf(category: string, top?: string): { quote: string; reply: string } {
  const gift = top ? `送您一份${top}` : '给您打个折';
  if (category === '餐饮')
    return {
      quote: '等了 20 分钟才拿到，东西都凉了',
      reply: `实在抱歉让您久等了！今天高峰单子集中，出餐慢了，放久了口感也差了。下次到店报手机尾号，${gift}，我们也把高峰时段的人手加上了。谢谢您的提醒！`,
    };
  return {
    quote: '等了 20 多分钟才轮到我，也没人招呼',
    reply: `实在抱歉让您久等了！那会儿人多，没顾上招呼您是我们的不对。下次来报手机尾号，${gift}，忙的时候我们也会先请您登记排号。谢谢您的提醒！`,
  };
}

function stock(c: Ctx): Reply {
  const lines = c.board.stats.top.map(
    (t) => `1. ${t.name}：今天卖了 ${t.qty} 份，明天备 ${Math.ceil(t.qty * 1.15)} 份`,
  );
  if (!lines.length) return { text: '今天周边好店还没卖出东西，没法按订单算备货。导入收银数据以后，我按收银流水算。' };
  return {
    text: `按今天周边好店卖的速度，明天建议这样备（多备一成半）：\n\n${lines.join('\n')}\n\n收银机上卖的不在里面，导入收银数据后会算得更准。`,
  };
}

function sales(c: Ctx): Reply {
  if (!c.owner) return { text: '导入收银数据要店长来做，店员账号看不到这个功能。' };
  return {
    text: '从收银系统（美团收银、银豹）导出报表上传就行，没有收银系统的用标准模板自己整理。导进来以后日报、补货建议就按真实流水算。',
    link: { to: '/sales', title: '销售数据', sub: '上传 Excel / CSV，先预览再导入', icon: 'sales' },
  };
}

function fallback(c: Ctx): Reply {
  return {
    text:
      `我是${c.shop}的 AI 店长。这一版我预设了几件事：**写营销文案**、**看新订单**、**分析接单数据**、` +
      `**生成经营日报**、**回复差评**、**备货建议**。可以点下面的推荐说法试试。`,
  };
}

export function replyFor(text: string, c: Ctx): Reply {
  if (/文案|营销|推广|朋友圈|小红书|抖音|宣传|海报/.test(text)) return marketing(c);
  if (/日报|周报|报告|总结/.test(text)) return report();
  if (/差评|评价|投诉|回复/.test(text)) return review(c);
  if (/备货|补货|库存|进货/.test(text)) return stock(c);
  if (/导入|收银|流水|报表/.test(text)) return sales(c);
  if (/分析|数据|卖得|热销|趋势|生意|营业额|多少钱/.test(text)) return analysis(c);
  if (/订单|新单|接单|几单|出餐|取货/.test(text)) return orders(c);
  return fallback(c);
}

/** 输入框上方的快捷按钮：label 是按钮上的字，text 是点了替店长说的话，skill 关了按钮就不出现 */
export const SUGGESTIONS = [
  { icon: 'megaphone', label: '写营销文案', skill: 'marketing', text: '帮我写一条朋友圈文案，推一下招牌' },
  { icon: 'bag', label: '看新订单', skill: 'orders', text: '现在有新单吗' },
  { icon: 'chart', label: '分析接单', skill: 'analysis', text: '分析一下今天的接单数据' },
  { icon: 'file', label: '生成日报', skill: 'report', text: '生成今天的经营日报' },
  { icon: 'reply', label: '回复差评', skill: 'reviews', text: '有差评吗，帮我回一下' },
  { icon: 'box', label: '备货建议', skill: 'stock', text: '明天备多少货' },
] as const satisfies readonly { icon: string; label: string; skill: SkillId; text: string }[];
