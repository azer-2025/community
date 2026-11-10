/**
 * 演示剧本：对话还没接家庭管家智能体（B3-12），这里按居民说的话挑一段预设回复。
 * 只有「一键报修 → 确认」是真的：调 dev_demo 接口建单，后台工单池马上能看到。
 */

export type CardAction = 'repair' | 'toast';

export interface OptionCard {
  tag: string;
  meta: string;
  title: string;
  desc: string;
  price: string;
  button: string;
  primary?: boolean;
  action: CardAction;
  toast?: string;
}

export interface Reply {
  /** 正文，**加粗**，空行分段，「1. 」开头的行排成编号列表 */
  text: string;
  cards?: OptionCard[];
  /** 正文后面接一张家庭相册卡片（真实数据：最近几张照片，点开进相册） */
  album?: boolean;
}

export const REPAIR_DRAFT = {
  category: '管道漏水',
  urgency: 'urgent',
  title: '卫生间吊顶漏水',
  description: '卫生间吊顶接缝在滴水，怀疑楼上卫生间防水或下水管渗漏。居民已放盆接水。',
};

const REPAIR: Reply = {
  text:
    '看照片，水是从吊顶接缝渗下来的，多半是**楼上卫生间的防水或下水管**出了问题。先做两件事：\n\n' +
    '1. 挪开下面的东西，放个盆接水；\n1. 靠近灯或插座的话，先**关掉电闸**。\n\n' +
    '要修好得去楼上查，我可以帮你：',
  cards: [
    {
      tag: '物业',
      meta: '2 小时内上门',
      title: '报给物业维修',
      desc: '先查楼上漏点，公区部分免费',
      price: '免费',
      button: '一键报修',
      primary: true,
      action: 'repair',
    },
    {
      tag: '商户',
      meta: '4.9 分 · 做过 128 单',
      title: '王师傅 · 防水检测',
      desc: '红外找漏点，修不好不收钱',
      price: '¥50 起',
      button: '预约',
      action: 'toast',
      toast: '演示版：商户预约还没接入',
    },
  ],
};

const WATER: Reply = {
  text: '好的，楼下**澍园超市**有桶装水，30 分钟内送到家门口。每单还会返 1% 到你的物业费里。',
  cards: [
    {
      tag: '商户',
      meta: '30 分钟送达',
      title: '澍园超市 · 桶装水 ×2',
      desc: '18.9L 饮用纯净水，空桶上门回收',
      price: '¥36',
      button: '下单',
      primary: true,
      action: 'toast',
      toast: '演示版：下单支付还没接入',
    },
  ],
};

const CHECKUP: Reply = {
  text: '社区卫生服务中心下周二、周四上午有老年人免费体检，需要带**身份证和医保卡**，空腹去。要帮你妈妈约哪天？',
  cards: [
    {
      tag: '卫生服务中心',
      meta: '65 岁以上免费',
      title: '下周二 上午 8:00',
      desc: '还剩 12 个名额',
      price: '免费',
      button: '预约',
      primary: true,
      action: 'toast',
      toast: '演示版：体检预约还没接入',
    },
    {
      tag: '卫生服务中心',
      meta: '65 岁以上免费',
      title: '下周四 上午 8:00',
      desc: '还剩 20 个名额',
      price: '免费',
      button: '预约',
      action: 'toast',
      toast: '演示版：体检预约还没接入',
    },
  ],
};

const ALBUM: Reply = {
  text: '家里人拍的照片都在**家庭相册**里，按拍摄时间分好了月份，同户的家人都能看、都能往里传。这是最近的几张：',
  album: true,
};

const FALLBACK: Reply = {
  text: '这一版是演示，我预设了四件事：**拍照报修**、**楼下送水**、**约社区体检**、**看家里的照片**。你可以点下面的推荐说法试试。',
};

export function replyFor(text: string, hasPhoto: boolean): Reply {
  if (hasPhoto || /漏|滴水|渗|坏了|报修|维修|堵/.test(text)) return REPAIR;
  if (/水/.test(text) && /送|买|桶/.test(text)) return WATER;
  if (/体检|医院|看病|预约/.test(text)) return CHECKUP;
  if (/照片|相片|相册|拍的/.test(text)) return ALBUM;
  return FALLBACK;
}

export const SUGGESTIONS = [
  { icon: 'camera', text: '拍一下，帮我看看哪里漏水' },
  { icon: 'water', text: '楼下超市送两桶水上来' },
  { icon: 'users', text: '帮我妈约下周的社区体检' },
  { icon: 'images', text: '看看家里最近拍的照片' },
] as const;
