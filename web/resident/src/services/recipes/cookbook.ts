/**
 * USDA FoodData Central, SR Legacy 2018-04, https://fdc.nal.usda.gov/download-datasets/
 * 食材名、fdc_id、每 100g 可食部的能量(kcal)、蛋白质/碳水/脂肪(g)：
 * food_nutrient.csv 中的 1008、1003、1005、1004。用原料生重，计入烹调油。
 * 克重和做法是本地的一人份家常配方，不是 USDA 推荐食谱。
 */
export const foods = {
  rice: ['大米', 169756, 365, 7.13, 79.95, 0.66],
  brown: ['糙米', 169703, 367, 7.54, 76.25, 3.2],
  millet: ['小米', 169702, 378, 11.02, 72.85, 4.22],
  quinoa: ['藜麦', 168874, 368, 14.12, 64.16, 6.07],
  flour: ['小麦粉', 168936, 364, 10.33, 76.31, 0.98],
  corn: ['甜玉米粒', 169998, 86, 3.27, 18.7, 1.35],
  sweet: ['红薯', 168482, 86, 1.57, 20.12, 0.05],
  egg: ['鸡蛋', 171287, 143, 12.56, 0.72, 9.51],
  milk: ['全脂牛奶', 172217, 61, 3.15, 4.78, 3.27],
  pork: ['猪里脊', 168249, 109, 20.95, 0, 2.17],
  shrimp: ['虾仁', 175179, 85, 20.1, 0, 0.51],
  salmon: ['三文鱼', 175167, 208, 20.42, 0, 13.42],
  tofu: ['豆腐', 172476, 76, 8.08, 1.87, 4.78],
  chickpeas: ['干鹰嘴豆', 173756, 378, 20.47, 62.95, 6.04],
  pumpkin: ['南瓜', 168448, 26, 1, 6.5, 0.1],
  carrot: ['胡萝卜', 170393, 41, 0.93, 9.58, 0.24],
  tomato: ['番茄', 170457, 18, 0.88, 3.89, 0.2],
  greens: ['小白菜', 170390, 13, 1.5, 2.18, 0.2],
  broccoli: ['西兰花', 170379, 34, 2.82, 6.64, 0.37],
  spinach: ['菠菜', 168462, 23, 2.86, 3.63, 0.39],
  cabbage: ['卷心菜', 169975, 25, 1.28, 5.8, 0.1],
  zucchini: ['西葫芦', 169291, 17, 1.21, 3.11, 0.32],
  mushroom: ['鲜香菇', 169242, 34, 2.24, 6.79, 0.49],
  garlic: ['大蒜', 169230, 149, 6.36, 33.06, 0.5],
  ginger: ['生姜', 169231, 80, 1.82, 17.77, 0.75],
  oil: ['菜籽油', 172336, 884, 0, 0, 100],
} as const;

export type Food = keyof typeof foods;
export type Nutrition = { kcal: number; protein: number; carbs: number; fat: number };
export interface Dish {
  name: string;
  ingredients: [Food, number][];
  method: string;
  nutrition: Nutrition;
}

function round(n: number) {
  return Math.round(n * 10) / 10;
}

function dish(name: string, recipe: Partial<Record<Food, number>>, method: string): Dish {
  const ingredients = Object.entries(recipe) as [Food, number][];
  function amount(column: 2 | 3 | 4 | 5) {
    return ingredients.reduce((sum, [key, g]) => sum + foods[key][column] * g, 0) / 100;
  }
  return {
    name,
    ingredients,
    method,
    nutrition: {
      kcal: Math.round(amount(2)),
      protein: round(amount(3)),
      carbs: round(amount(4)),
      fat: round(amount(5)),
    },
  };
}

// 逐道先展示到 0.1g，再相加，保证屏幕上每列合计一致；人数只影响采购量。
export function totals(dishes: Dish[]): Nutrition {
  const sum = (column: keyof Nutrition) => round(dishes.reduce((n, d) => n + d.nutrition[column], 0));
  return { kcal: sum('kcal'), protein: sum('protein'), carbs: sum('carbs'), fat: sum('fat') };
}

export const breakfasts = [
  dish(
    '南瓜牛奶小米粥',
    { pumpkin: 100, millet: 75, milk: 200 },
    '小米加水煮开，放南瓜丁煮软，倒入牛奶小火搅匀，热透即可。',
  ),
  dish(
    '番茄鸡蛋疙瘩汤',
    { tomato: 120, flour: 75, egg: 100, oil: 5 },
    '面粉滴水拌成小粒。热油炒软番茄，加水烧开，下疙瘩煮透，淋入蛋液煮至全熟。',
  ),
  dish(
    '鲜虾青菜杂粮粥',
    { shrimp: 80, greens: 100, rice: 45, brown: 45, ginger: 3, oil: 5 },
    '糙米泡软，加大米和水煮稠。放姜末、去虾线的虾仁和青菜末，加油煮至全熟。',
  ),
  dish(
    '香菇豆腐焖藜麦',
    { tofu: 160, quinoa: 75, mushroom: 60, oil: 5 },
    '香菇切丝炒香，加豆腐丁、洗净的藜麦与水，盖上锅盖小火焖至熟软。',
  ),
  dish(
    '姜丝肉末双米粥',
    { pork: 90, rice: 45, millet: 40, ginger: 3, oil: 5 },
    '双米加水煮至开花。里脊剁碎，用油和姜丝炒散，加入粥中煮透。',
  ),
  dish(
    '鹰嘴豆玉米糊',
    { chickpeas: 65, corn: 140, pumpkin: 120, oil: 4 },
    '鹰嘴豆提前冷藏泡软，换水煮熟。再加南瓜和玉米煮烂，拌油，压泥或打糊。',
  ),
  dish(
    '胡萝卜鸡蛋饼',
    { carrot: 70, flour: 70, egg: 100, oil: 6 },
    '胡萝卜擦细丝，和面粉、鸡蛋及少量水搅匀。薄刷油，小火摊饼，两面煎透。',
  ),
  dish(
    '菠菜豆腐小米羹',
    { millet: 75, tofu: 160, spinach: 100, oil: 5 },
    '小米加水煮软，加入豆腐丁和油。菠菜焯水切碎后放入，煮透。',
  ),
];
export const staples = [
  dish('糙米饭', { rice: 45, brown: 45 }, '糙米泡软，和大米一起加水焖熟。'),
  dish('玉米小米饭', { millet: 65, corn: 90 }, '小米洗净，放入玉米粒，加水焖至熟软。'),
  dish('南瓜藜麦饭', { rice: 45, quinoa: 40, pumpkin: 75 }, '南瓜切小块，铺在洗好的大米和藜麦上，加水焖熟。'),
  dish('红薯糙米饭', { brown: 55, sweet: 140 }, '糙米泡软，加入切块的红薯，加水焖透。'),
  dish('藜麦小米饭', { quinoa: 40, millet: 45 }, '藜麦和小米洗净，加水煮熟，关火后再焖几分钟。'),
  dish('胡萝卜二米饭', { rice: 50, millet: 40, carrot: 65 }, '胡萝卜切丁，和洗好的大米、小米一起加水煮熟。'),
];
export const mains = [
  dish('番茄炒蛋', { tomato: 160, egg: 120, oil: 8 }, '鸡蛋打散，热油炒熟盛出。番茄切块炒出汁，倒回鸡蛋一同烧透。'),
  dish('姜丝蒸三文鱼', { salmon: 115, ginger: 5 }, '三文鱼去皮去刺，铺姜丝，水开后上锅蒸至中心熟透，再检查有无细刺。'),
  dish(
    '西兰花炒虾仁',
    { shrimp: 140, broccoli: 100, garlic: 4, oil: 8 },
    '西兰花切小朵焯熟。用油炒香蒜末，加入去虾线的虾仁和西兰花翻炒至全熟。',
  ),
  dish('香菇烧豆腐', { mushroom: 85, tofu: 220, oil: 8 }, '油热后炒香切片的鲜香菇，放豆腐块，加少量水，焖至熟透收汁。'),
  dish(
    '胡萝卜炒里脊',
    { carrot: 100, pork: 125, ginger: 4, oil: 8 },
    '里脊切细丝，用油和姜末炒散，加胡萝卜丝及少量水，焖至肉丝全熟。',
  ),
  dish(
    '番茄炖鹰嘴豆',
    { tomato: 140, chickpeas: 65, oil: 5 },
    '鹰嘴豆提前冷藏泡软，换水煮熟。用油炒软番茄，加入熟豆和少量水，炖至软烂。',
  ),
  dish(
    '虾仁蒸蛋',
    { egg: 100, shrimp: 90, ginger: 3 },
    '蛋液和温水搅匀，放入去虾线的虾仁和姜末，盖盘蒸到虾仁和蛋液完全熟透。',
  ),
  dish(
    '肉末炖豆腐',
    { tofu: 145, pork: 80, oil: 5, garlic: 5 },
    '热油炒香蒜末和里脊肉末，放入豆腐丁，加水炖至肉熟透、豆腐入味。',
  ),
  dish(
    '西葫芦烩三文鱼',
    { salmon: 110, zucchini: 100, ginger: 4 },
    '鱼肉去皮去刺，切块，和姜丝、西葫芦加少量水炖熟。装盘前再检查有无细刺。',
  ),
  dish(
    '香菇蒸里脊',
    { pork: 145, mushroom: 80, ginger: 4, oil: 5 },
    '里脊切薄片，拌入姜末和油，平铺在切片的鲜香菇上，水开后蒸至肉片全熟。',
  ),
];
export const sides = [
  dish('蒜香小白菜', { greens: 170, garlic: 4, oil: 6 }, '蒜切末，热油炒香，先放菜梗再下菜叶，炒至熟软。'),
  dish('清炒西葫芦', { zucchini: 170, oil: 6 }, '西葫芦切薄片，热油下锅，加少量水翻炒至熟软。'),
  dish(
    '香菇扒菠菜',
    { mushroom: 60, spinach: 130, oil: 5 },
    '菠菜焯熟沥水。鲜香菇切片用油炒熟，加少量水煮软，浇在菠菜上。',
  ),
  dish('清蒸南瓜', { pumpkin: 180 }, '南瓜切成均匀的小块，上锅蒸至筷子能轻松穿透。'),
  dish('蒜蓉西兰花', { broccoli: 150, garlic: 5, oil: 5 }, '西兰花切小朵焯熟。蒜末用油炒香，加西兰花翻炒至熟软。'),
  dish('番茄烩卷心菜', { cabbage: 140, tomato: 70, oil: 6 }, '番茄切丁，用油炒至出汁。放入切丝的卷心菜，焖煮至熟软。'),
  dish('姜汁菠菜', { spinach: 170, ginger: 4, oil: 6 }, '菠菜焯水后沥干。生姜擦成泥，加油炒香，再与菠菜一起加热至熟。'),
];
