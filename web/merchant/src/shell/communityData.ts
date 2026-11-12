import { reviewOf } from './script';
import { TONE } from './ui';

/**
 * 社区演示数据：居民端的社区（论坛、笔记、点评）还在规划（D-214），中台没有帖子、笔记、点评的接口。
 * 先按本店的经营类别和商品写一份看样子，种子是商户编号，每次打开都一样。页面上标「演示数据」；接口好了整个文件删掉。
 */

export interface Review {
  id: number;
  who: string;
  stars: number;
  when: string;
  text: string;
  tags: string[];
  /** 已回复的回复内容 */
  reply?: string;
}

export interface Note {
  id: number;
  /** 封面上的大字（小红书的文字封面），\n 换行 */
  cover: string;
  /** 封面底色 */
  tint: string;
  /** 封面高宽比，瀑布流里高低错开 */
  ratio: number;
  title: string;
  who: string;
  likes: number;
  /** 写的是本店 */
  mine: boolean;
}

export interface Thread {
  id: number;
  tag: string;
  title: string;
  body: string;
  who: string;
  replies: number;
  when: string;
  /** 本店发的 */
  official?: boolean;
}

export interface CommunityData {
  score: number;
  count: number;
  /** 好评率 % */
  good: number;
  /** 分项评分：口味、环境、服务…… */
  subs: [string, number][];
  /** 居民评价里提得最多的词和次数 */
  tags: [string, number][];
  reviews: Review[];
  notes: Note[];
  threads: Thread[];
}

type Fill = (s: string) => string;
type ReviewT = [stars: number, text: string, tags: string[], reply?: string];
type NoteT = [cover: string, title: string, mine: boolean];
type ThreadT = [tag: string, title: string, body: string, official?: boolean];

interface Pack {
  subs: string[];
  tags: string[];
  reviews: ReviewT[];
  notes: NoteT[];
  threads: ThreadT[];
}

const PACKS: Record<string, Pack> = {
  餐饮: {
    subs: ['口味', '环境', '服务'],
    tags: ['分量足', '老味道', '出餐快', '价格实在', '干净'],
    reviews: [
      [5, '{a}吃了好多年了，还是小时候那个味。', ['老味道', '分量足'], '谢谢老街坊一直照顾，明早早点来，第一锅最香！'],
      [5, '早上七点多人有点多，不过出餐挺快，五分钟就拿到了。', ['出餐快']],
      [5, '{b}分量足，十来块钱吃得很饱。', ['价格实在', '分量足']],
      [4, '送到楼下还是热的，备注少放辣也照做了。', ['出餐快'], '收到，下次还按少辣给您做～'],
      [5, '老板人很好，下雨天让我在店里坐着吃完再走。', ['干净']],
      [3, '味道可以，就是高峰期桌子挤，没地方坐。', [], '高峰确实挤，门口新加了两张桌子，下次来试试。'],
    ],
    notes: [
      ['汉阳过早\n天花板', '住澍园三年，楼下这家{a}我吃不腻', true],
      ['5 家早餐\n实测', '澍园周边早餐店实测，第一名没想到', false],
      ['{b}\n要趁热', '{shop}的{b}，一定要趁热吃', true],
      ['带娃过早', '周末带娃过早，小朋友一口气吃了半份{b}', true],
      ['早起\n打卡 30 天', '早起打卡第 30 天，靠一碗{a}续命', false],
      ['一周早餐\n不重样', '上班族早餐不踩雷，一周七天不重样', false],
    ],
    threads: [
      ['求推荐', '小区附近有能送早餐上楼的吗？', '家里老人腿脚不方便，想每天早上送一份到家，有推荐的吗？'],
      ['商家公告', '{shop}：下周起 6 点准时开门', '早上赶时间的街坊可以在社区里先下单，到店报手机尾号直接拿。', true],
      ['拼单', '周末团一下{b}，凑 10 份老板送一份', '周六早上 8 点在东门拿，要的楼下留言。'],
      ['闲聊', '大家早上几点出门？东门七点半堵得不行', '送完孩子再去上班，每天都卡在东门那个路口。'],
      ['求助', '东门电动车充电桩是不是坏了？', '昨晚充了一夜还是没电，有遇到一样情况的吗？'],
    ],
  },
  生鲜: {
    subs: ['品质', '价格', '服务'],
    tags: ['新鲜', '称足', '价格实在', '送货快', '品种全'],
    reviews: [
      [5, '{a}很新鲜，老板帮着挑的都是好的。', ['新鲜'], '谢谢支持，明天还有新到的，给您留着。'],
      [5, '称足，不缺斤少两，结账还给抹零。', ['称足', '价格实在']],
      [5, '晚上八点去菜还挺全，下班顺路很方便。', ['品种全']],
      [4, '下单后半小时就送到了，菜叶子没压坏。', ['送货快']],
      [5, '{b}比超市便宜一块多，个头还大。', ['价格实在']],
      [3, '这次的{b}有两个不太好，老板说下次来给换。', [], '不好意思，下次来直接找我换，再送您两个。'],
    ],
    notes: [
      ['下班顺路\n买菜', '下班顺路买菜，{shop}今天的{a}很新鲜', true],
      ['一周菜钱\n¥186', '两口之家一周买菜花多少？记账给大家看', true],
      ['{b}\n怎么挑', '{b}挑选小技巧，菜店老板教的', true],
      ['冰箱\n收纳', '买菜回家十分钟，冰箱这样收能放一周', false],
      ['澍园\n买菜地图', '澍园周边买菜地图，哪家什么便宜', false],
      ['{a}\n三吃', '一斤{a}做三个菜，两个人吃刚好', true],
    ],
    threads: [
      ['求推荐', '哪家的鸡蛋是真土鸡蛋？', '想给孩子买，超市的不太放心，社区周边有推荐的吗？'],
      ['商家公告', '{shop}：今天到了一批{a}', '晚上 8 点前在社区下单，当天送到楼下。', true],
      ['拼单', '周末拼一箱水果，有一起的吗', '一箱太多吃不完，想找两三家一起分，东门拿货。'],
      ['闲聊', '最近菜价是不是涨了？', '上周青菜两块，这周两块五了。'],
      ['求助', '快递驿站周末几点关门？', '上周日下午五点去已经关了。'],
    ],
  },
  理发美容: {
    subs: ['技术', '环境', '服务'],
    tags: ['剪得好', '不推销', '价格实在', '干净', '不用等'],
    reviews: [
      [5, '说了想要什么样，剪出来一模一样，全程没推销办卡。', ['剪得好', '不推销'], '谢谢认可，下次来还找我。'],
      [5, '给孩子剪的，师傅很有耐心，一直哄着。', ['剪得好']],
      [5, '店里很干净，毛巾都是一次性的。', ['干净']],
      [4, '提前在社区里约了，到店不用等。', ['不用等']],
      [5, '{a}价格公道，比商场里的店实在。', ['价格实在']],
      [3, '剪得还行，就是吹的时候有点烫。', [], '不好意思，已经提醒师傅注意温度，下次来跟我们说一声。'],
    ],
    notes: [
      ['男生短发\n别乱剪', '男生短发怎么跟理发师说？{shop}剪完很清爽', true],
      ['学生党\n剪头', '学生党剪头不踩雷，{b}剪得很精神', true],
      ['不办卡\n的店', '终于找到一家不推销办卡的理发店', true],
      ['带爸妈\n剪头', '带爸妈来剪头，老人家也剪得很精神', true],
      ['夏天\n剪短了', '夏天剪短了，每天洗头省十分钟', false],
      ['发型\n怎么说', '理发前把这三句话说清楚，基本不会翻车', false],
    ],
    threads: [
      ['求推荐', '小区附近哪里剪头不推销？', '每次去都被拉着办卡，想找个安安静静剪头的地方。'],
      ['商家公告', '{shop}：周二学生剪发不用排队', '可以在社区里先约时间，到店报手机尾号。', true],
      ['闲置', '出一个九成新的电吹风', '买了没怎么用，30 块自提，东门附近。'],
      ['闲聊', '小孩第一次剪头哭得不行，有什么办法？', '两岁半，一看到剪刀就哭。'],
      ['求助', '楼下停车位晚上总被占', '8 栋门口那个车位，连着三天被外面的车占了。'],
    ],
  },
};

const GENERIC: Pack = {
  subs: ['质量', '环境', '服务'],
  tags: ['东西好', '价格实在', '服务好', '干净'],
  reviews: [
    [5, '{a}不错，老板很热情。', ['东西好', '服务好'], '谢谢支持，欢迎常来！'],
    [5, '价格实在，离家近很方便。', ['价格实在']],
    [4, '店里收拾得很干净。', ['干净']],
    [5, '在社区里约好了时间，去了直接办。', ['服务好']],
    [3, '东西还行，就是周末人多要等。', [], '周末人多，可以提前在社区里约，不用排队。'],
  ],
  notes: [
    ['家门口\n的好店', '家门口的宝藏小店，{a}很不错', true],
    ['澍园\n生活地图', '澍园周边生活地图，买什么去哪家', false],
    ['{a}\n真实测评', '{shop}的{a}，用了一个月说说感受', true],
    ['周末\n去哪', '周末不出远门，社区附近逛一圈', false],
  ],
  threads: [
    ['求推荐', '小区附近有什么好店推荐？', '刚搬来，想知道周边哪些店靠谱。'],
    ['商家公告', '{shop}：本周上新{a}', '社区里下单可以送到楼下。', true],
    ['闲聊', '大家周末都去哪儿？', '带孩子出去转转，有推荐的地方吗？'],
  ],
};

const PEOPLE = [
  '3 栋小陈',
  '汉阳吃货',
  '澍园王阿姨',
  '爱跑步的周周',
  '6 栋李叔',
  '下班就回家',
  '朵朵妈妈',
  '早起的鸟',
  '南门小刘',
  '社区老住户',
  '8 栋小林',
  '喜欢做饭',
];
const DAYS = ['今天', '昨天', '2 天前', '3 天前', '5 天前', '1 周前', '2 周前'];
const AGO = ['10 分钟前', '35 分钟前', '1 小时前', '3 小时前', '昨天', '2 天前'];
const TINTS = [TONE.orange, TONE.blue, TONE.green, TONE.pink, TONE.purple, TONE.teal, TONE.yellow];
const RATIOS = [1.33, 1, 1.25, 1.33, 1.1, 1.25];

/** goods：本店商品名，卖得好的在前 */
export function buildCommunity(merchantId: number, category: string, shop: string, goods: string[]): CommunityData {
  const pack = PACKS[category] ?? GENERIC;
  const r = rng(merchantId * 7919 + 13);
  /** 发言的人：打乱后依次取，挨着的两条不会是同一个人 */
  const people = [...PEOPLE].sort(() => r() - 0.5);
  let turn = 0;
  const who = () => people[turn++ % people.length];
  const [a = '招牌', b = a, c = b] = goods;
  const fill: Fill = (s) => s.replaceAll('{a}', a).replaceAll('{b}', b).replaceAll('{c}', c).replaceAll('{shop}', shop);

  const bad = reviewOf(category, a);
  const reviews: Review[] = [
    { id: 0, who: who(), stars: 2, when: '今天', text: bad.quote, tags: [] },
    ...pack.reviews.map(([stars, text, tags, reply], i) => ({
      id: i + 1,
      who: who(),
      stars,
      when: DAYS[Math.min(DAYS.length - 1, i + 1)],
      text: fill(text),
      tags,
      reply,
    })),
  ];

  const score = Math.round((4.6 + r() * 0.3) * 10) / 10;
  const sub = () => Math.min(4.9, Math.max(4, Math.round((score + (r() - 0.5) * 0.4) * 10) / 10));
  return {
    score,
    count: 120 + Math.floor(r() * 140),
    good: 94 + Math.floor(r() * 5),
    subs: pack.subs.map((s) => [s, sub()]),
    tags: pack.tags.slice(0, 3).map((t, i) => [t, Math.round((40 - i * 8) * (0.7 + r() * 0.6))]),
    reviews,
    notes: pack.notes.map(([cover, title, mine], i) => ({
      id: i,
      cover: fill(cover),
      tint: TINTS[i % TINTS.length],
      ratio: RATIOS[i % RATIOS.length],
      title: fill(title),
      who: who(),
      likes: Math.round(20 + r() ** 2 * 1800),
      mine,
    })),
    threads: pack.threads.map(([tag, title, body, official], i) => ({
      id: i,
      tag,
      title: fill(title),
      body: fill(body),
      who: official ? shop : who(),
      replies: official ? 4 + Math.floor(r() * 12) : 3 + Math.floor(r() * 40),
      when: AGO[i % AGO.length],
      official,
    })),
  };
}

/** 1234 → 「1.2k」 */
export const likes = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n));

/** 可复现的随机数（mulberry32）：同一家店每次打开看到的演示内容一样 */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
