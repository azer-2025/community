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
  /** 正文后面接一张本户待取快递卡片（真实数据：取件码） */
  parcels?: boolean;
  /** 正文后面接一张周边好店卡片（真实数据：进行中的订单、今天的号、最近的预约、能用的券，D-229） */
  shops?: boolean;
  /** 正文后面接一张家庭守护卡片（真实数据：长辈今日报平安状态与家庭私档急救入口，FE-45） */
  elder?: boolean;
  /** 正文后面接一张入口卡片，点了进对应页面 */
  link?: { to: string; title: string; sub: string; tone: 'yellow' | 'orange' | 'brown'; icon: 'policy' | 'life' };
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
  text:
    '小区周边入驻的店都在**周边好店**里，便利店的饮用水、生鲜店的菜都能在线下单，选「送货上门」送到家门口再付钱。' +
    '你现在的订单和预约在这儿：',
  shops: true,
};

const SHOPS: Reply = {
  text: '你在**周边好店**的订单、排号和预约都在这儿。店里接单、备好、叫到你的号，或者取消了预约，「消息」里都会告诉你：',
  shops: true,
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

const PARCELS: Reply = {
  text: '驿站入库时按手机尾号认出是你家的件，取件码都在这儿，到驿站报码就能取：',
  parcels: true,
};

const ELDER: Reply = {
  text: '家里长辈每天点一下「今天我很好」就能报平安，你在这儿可以实时看签到、管理授权，超过时间没动静也能请社区值班人员**上门敲门看一眼**：',
  elder: true,
};

const POLICY: Reply = {
  text:
    '社区把居民能申请的补贴和优惠整理成了**惠民政策**，每条都写清了谁能领、领多少、要带什么、去哪办，' +
    '比如高龄津贴、医保、助残、育儿这些。你家能领哪几条，我之后能按家里情况帮你逐条对一遍。',
  link: { to: '/s/policy/', title: '惠民政策', sub: '按主题分好，点开看条件和材料', tone: 'yellow', icon: 'policy' },
};

const LIFE: Reply = {
  text:
    '保洁、家电维修、搬家、洗衣都能在**生活助手**里找。价格是服务商在物业备案的价目，同一个项目几家放在一起，' +
    '可以按价格排一排再挑。',
  link: { to: '/s/life/', title: '生活助手', sub: '保洁 · 家电维修 · 搬家 · 洗衣', tone: 'orange', icon: 'life' },
};

const FALLBACK: Reply = {
  text:
    '这一版是演示，我预设了几件事：**拍照报修**、**查快递**、**看爸妈报平安**、**找保洁**、**看能领的补贴**、**周边好店的订单和预约**、' +
    '**约社区体检**、**看家里的照片**。你可以点下面的推荐说法试试。',
};

export function replyFor(text: string, hasPhoto: boolean): Reply {
  if (hasPhoto) return REPAIR;
  // 家电维修、保洁这些是生活助手的上门服务，不是报给物业，先认
  if (/保洁|打扫|家政|搬家|洗衣|干洗|清洗|家电/.test(text)) return LIFE;
  if (/漏|滴水|渗|坏了|报修|维修|堵/.test(text)) return REPAIR;
  if (/水/.test(text) && /送|买|桶/.test(text)) return WATER;
  if (/订单|外卖|下单|买菜|优惠券|领券|排号|叫号|周边|好店|理发/.test(text)) return SHOPS;
  if (/体检|医院|看病|预约/.test(text)) return CHECKUP;
  if (/爸妈|父母|老人|爷爷|奶奶|外公|外婆|签到|报平安|守护|敲门/.test(text)) return ELDER;
  if (/照片|相片|相册|拍的/.test(text)) return ALBUM;
  if (/快递|包裹|取件|驿站/.test(text)) return PARCELS;
  if (/政策|补贴|津贴|补助|优惠|能领/.test(text)) return POLICY;
  return FALLBACK;
}

/**
 * 输入框上方的快捷按钮。label 是按钮上的字，text 是点了替居民说的那句话，
 * service 是它对应的服务 key（ui.tsx 的 SERVICE_GROUPS）：运营后台没下发这项服务，按钮就不出（D-139）。
 */
export const SUGGESTIONS = [
  { emoji: '📷', label: '拍照报修', service: 'repair', text: '拍一下，帮我看看哪里漏水' },
  { emoji: '💗', label: '看爸妈签到', service: 'elder-family', text: '看看爸妈今天报平安了吗' },
  { emoji: '📦', label: '查快递', service: 'parcels', text: '我有快递到了吗' },
  { emoji: '🧹', label: '找保洁', service: 'life', text: '想找人来做个深度保洁' },
  { emoji: '🧧', label: '领补贴', service: 'policy', text: '我家能领哪些补贴' },
  { emoji: '🖼️', label: '家庭相册', service: 'album', text: '看看家里最近拍的照片' },
  { emoji: '💧', label: '送水上门', service: 'shops', text: '楼下超市送两桶水上来' },
  { emoji: '🩺', label: '约体检', service: 'health', text: '帮我妈约下周的社区体检' },
] as const satisfies readonly { emoji: string; label: string; service: string; text: string }[];

/** 点首页的管家形象：管家先开口打个招呼，居民接着说 */
export const GREET: Reply = {
  text:
    '你好，我是**澍智管家**。家里的事直接跟我说就行：报修、查快递、找保洁、看能领的补贴、约社区体检……' +
    '东西坏了也可以拍张照片发给我。',
};
