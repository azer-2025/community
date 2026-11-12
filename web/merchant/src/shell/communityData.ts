import { TONE } from './ui';

/**
 * 社区演示数据：居民端的社区（论坛、笔记）还在规划（D-214），中台没有帖子、笔记的接口；点评已经是真的（D-217，不在这里）。
 * 先按本店的经营类别和商品写一份看样子，种子是商户编号，每次打开都一样。页面上标「演示数据」；接口好了整个文件删掉。
 */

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
  notes: Note[];
  threads: Thread[];
}

type Fill = (s: string) => string;
type NoteT = [cover: string, title: string, mine: boolean];
type ThreadT = [tag: string, title: string, body: string, official?: boolean];

interface Pack {
  notes: NoteT[];
  threads: ThreadT[];
}

const PACKS: Record<string, Pack> = {
  餐饮: {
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

  return {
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
