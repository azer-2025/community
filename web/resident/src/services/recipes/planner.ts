import type { FridgeItem, MealKey, Member } from './api';
import { breakfasts, type Dish, type Food, foods, mains, sides, staples } from './cookbook.ts';

export type Period = 'day' | 'week' | 'month';
export const periods = { day: '每日', week: '每周', month: '每月' } as const;
export type MenuDay = { date: string; breakfast: Dish[]; lunch: Dish[]; dinner: Dish[] };
export const meals = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐' } as const;
export const allDishes = (day: MenuDay) => [...day.breakfast, ...day.lunch, ...day.dinner];

// 日期字符串已是北京时间，纯 UTC 日历运算，避免设备所在时区和夏令时改变日历长度。
export function datesFor(period: Period, date: string) {
  const [year, month, day] = date.split('-').map(Number);
  const count = period === 'month' ? new Date(Date.UTC(year, month, 0)).getUTCDate() : period === 'week' ? 7 : 1;
  return Array.from({ length: count }, (_, i) =>
    new Date(Date.UTC(year, month - 1, (period === 'month' ? 1 : day) + i)).toISOString().slice(0, 10),
  );
}

// 以实际配料而非菜名筛选。只接受完整词，拒绝把不懂的部分当成“没有忌口”。
const names = new Map<string, Food[]>();
for (const key of Object.keys(foods) as Food[]) names.set(foods[key][0], [key]);
function aliases(words: string, ...keys: Food[]) {
  for (const word of words.split(' ')) names.set(word, keys);
}
aliases('米 大米类 稻米 米饭', 'rice', 'brown');
aliases('白米 白米饭', 'rice');
aliases('米类', 'rice', 'brown', 'millet');
aliases('小麦 麦 面 面食 面粉 麸质 麸质不耐受', 'flour');
aliases('玉米 玉米粒 甜玉米', 'corn');
aliases('番薯 地瓜', 'sweet');
aliases('蛋 鸡蛋清 鸡蛋黄 蛋类 蛋清 蛋黄 禽蛋', 'egg');
aliases('奶 牛奶 乳制品 乳类 乳糖 乳糖不耐受 牛乳 奶制品 乳蛋白 牛奶蛋白', 'milk');
aliases('肉 肉类 猪肉 里脊 里脊肉 瘦肉 红肉 猪', 'pork');
aliases('虾 虾类 鲜虾 大虾 河虾 海虾 甲壳类 甲壳动物 虾蟹 贝壳类', 'shrimp');
aliases('鱼 鱼肉 鱼类 鲑鱼 海鱼', 'salmon');
aliases('水产 水产品 鱼虾 鱼虾蟹 海鲜 海产品 海鲜类', 'salmon', 'shrimp');
aliases('素 素食 全素 纯素 荤 荤菜 动物制品', 'salmon', 'shrimp', 'pork', 'milk', 'egg');
aliases('蛋奶素', 'salmon', 'shrimp', 'pork');
aliases('豆 豆制品 豆类', 'tofu', 'chickpeas');
aliases('黄豆 大豆 大豆制品 嫩豆腐 老豆腐 豆浆', 'tofu');
aliases('鹰嘴豆', 'chickpeas');
aliases('西红柿', 'tomato');
aliases('萝卜 红萝卜', 'carrot');
aliases('青菜 上海青 油菜 白菜', 'greens');
aliases('花椰菜 绿花菜 西蓝花', 'broccoli');
aliases('包菜 圆白菜 甘蓝', 'cabbage');
aliases('香菇 蘑菇 菌类 菌菇 菌菇类', 'mushroom');
aliases('蒜 蒜蓉', 'garlic');
aliases('姜 姜丝', 'ginger');
aliases('葱姜蒜', 'garlic', 'ginger');
aliases('油 植物油 食用油', 'oil');
// 配方确实未用到的常见忌口；如扩充原料需同步维护。
aliases(
  '花生 花生油 坚果 坚果类 树坚果 杏仁 核桃 芝麻 芝麻油 辣 辣椒 辛辣 少辣 葱 香菜 香葱 洋葱 牛肉 羊肉 鸡肉 贝类 螃蟹 蟹 蜂蜜 酒 料酒 白糖 添加糖 食盐 盐 味精 酱油 内脏',
);
const noRestriction = new Set(['无', '无忌口', '没有', '没有忌口', '无过敏', '无过敏史']);
function terms(value: string) {
  return value
    .normalize('NFKC')
    .split(/[、,;。/|\s]+/u)
    .map((word) =>
      noRestriction.has(word) ? '' : word.replace(/^(不吃|不要|忌口[:：]?|忌)(?=.)/u, '').replace(/(.+)过敏$/u, '$1'),
    )
    .filter((word) => word && !noRestriction.has(word));
}
export function preferences(members: Member[], extra: string) {
  const requested = [...new Set([...members.flatMap((m) => terms(m.allergies)), ...terms(extra)])];
  const blocked = new Set<Food>();
  const unknown: string[] = [];
  for (const term of requested) {
    const keys = names.get(term);
    if (!keys) unknown.push(term);
    else for (const key of keys) blocked.add(key);
  }
  return { requested, blocked, unknown };
}

function allowed(dish: Dish, prefs: ReturnType<typeof preferences>) {
  return dish.ingredients.every(([key]) => !prefs.blocked.has(key));
}

// 单换只返回候选，不修改原计划。午晚餐固定按主食、主菜、蔬菜排列。
export function replaceDish(
  day: MenuDay,
  meal: MealKey,
  index: number,
  prefs: ReturnType<typeof preferences>,
): Dish | null {
  if (prefs.unknown.length || !Number.isInteger(index)) return null;
  const current = day[meal]?.[index];
  const pool = (meal === 'breakfast' ? [breakfasts] : [staples, mains, sides])[index];
  if (!current || !pool) return null;
  const start = pool.findIndex((dish) => dish.name === current.name);
  if (start < 0) return null;

  const used = new Set(allDishes(day).map((dish) => dish.name));
  let fallback: Dish | null = null;
  for (let step = 1; step < pool.length; step++) {
    const next = pool[(start + step) % pool.length];
    if (next.name === current.name || !allowed(next, prefs)) continue;
    if (!used.has(next.name)) return next;
    // 只有同日其他餐的菜可选时允许重复，绝不放宽忌口。
    fallback ??= next;
  }
  return fallback;
}

export function stockedFoods(fridge: FridgeItem[]) {
  const known = new Set<Food>();
  for (const item of fridge) {
    const keys = names.get(item.name.trim());
    if (keys?.length === 1) known.add(keys[0]);
  }
  return known;
}

type Options = {
  members: Member[];
  extra: string;
  fridge: FridgeItem[];
  date: string;
  period: Period;
  variant: number;
  single: boolean;
};

export function arrange({ members, extra, fridge, date, period, variant, single }: Options) {
  const prefs = preferences(members, extra);
  const stocked = stockedFoods(fridge);
  const empty = (error: string) => ({ days: [] as MenuDay[], error, prefs, stocked });
  if (!single && !members.length) return empty('请至少勾选一位用餐人。');
  if (prefs.unknown.length)
    return empty(`暂时无法识别「${prefs.unknown.join('、')}」。请改用具体食材名，用顿号分隔，确认后再生成。`);
  const score = (d: Dish) => d.ingredients.filter(([key]) => stocked.has(key)).length;
  function available(list: Dish[]) {
    return list.filter((d) => allowed(d, prefs)).sort((a, b) => score(b) - score(a));
  }
  const morning = available(breakfasts),
    grain = available(staples),
    main = available(mains),
    vegetable = available(sides);
  const missing = [
    !morning.length && '早餐',
    !grain.length && '主食',
    !main.length && '主菜',
    !vegetable.length && '蔬菜',
  ].filter(Boolean);
  if (missing.length)
    return empty(`当前菜库没有符合忌口的${missing.join('、')}，暂时排不出完整三餐。请保留必要忌口，另选合适的食谱。`);
  // 同一类按冰箱匹配度排序后轮用；候选不够时允许重复，但不放宽条件。
  const pair = (index: number) => [
    grain[index % grain.length],
    main[index % main.length],
    vegetable[index % vegetable.length],
  ];
  const days = datesFor(period, date).map((day) => {
    // 固定自然日的轮换序号；同一天在日、周、月视图内显示同一份菜谱。
    const i = (Date.parse(day) - Date.UTC(1900, 0, 1)) / 86_400_000;
    return {
      date: day,
      breakfast: [morning[(variant + i) % morning.length]],
      lunch: pair(variant + i * 2),
      dinner: pair(variant + i * 2 + 1),
    };
  });
  return { days, error: '', prefs, stocked };
}

export function groceries(day: MenuDay, people: number) {
  const result = new Map<Food, number>();
  for (const dish of allDishes(day)) {
    for (const [key, g] of dish.ingredients) result.set(key, (result.get(key) ?? 0) + g * people);
  }
  return Array.from(result);
}

export type BoughtAmounts = Partial<Record<Food, number>>;

export function shoppingList(days: readonly MenuDay[], people: number, bought: BoughtAmounts = {}) {
  const result = new Map<Food, { grams: number; dates: [date: string, grams: number][] }>();
  for (const day of days) {
    for (const [key, grams] of groceries(day, people)) {
      const current = result.get(key) ?? { grams: 0, dates: [] };
      current.grams += grams;
      current.dates.push([day.date, grams]);
      result.set(key, current);
    }
  }
  return Array.from(result, ([key, { grams, dates }]) => ({
    key,
    grams,
    dates,
    remaining: Math.max(0, grams - (bought[key] ?? 0)),
  }));
}
