import type { MealKey } from '../recipes/api';
import { type Dish, type Food, foods } from '../recipes/cookbook.ts';
import type { MealRef, MealSnapshot } from '../recipes/meal-api';
import { type MenuDay, preferences, replaceDish } from '../recipes/planner.ts';

export type MealChoice = {
  ref: MealRef;
  people: number;
  avoid: Food[];
  dishes: string[];
  confirmed: true;
  reuse?: true;
};

export function slotFor(at: string): MealKey {
  const hour = Number(at.slice(11, 13));
  return hour < 10 ? 'breakfast' : hour < 16 ? 'lunch' : 'dinner';
}

export function refFor(m: MealRef): MealRef {
  const { recipeId, version, date, slot } = m;
  return { recipeId, version, date, slot };
}

export const gramsLine = (name: string, grams: number) => `${name} · ${grams} 克`;

export function quantities(dishes: Dish[], people: number, cookedPeople: Record<string, number> = {}) {
  const amounts = new Map<Food, number>();
  for (const dish of dishes)
    for (const [key, grams] of dish.ingredients)
      amounts.set(key, (amounts.get(key) ?? 0) + grams * (cookedPeople[dish.name] ?? people));
  return Array.from(amounts, ([key, grams]) => ({ key, grams, name: foods[key][0] }));
}

// 保留已买克数，增加人数时只提示需要补买的差额。做法、作业进度与菜谱版本互不覆盖。
export function remaining(ingredients: MealSnapshot['ingredients'], purchased: string[]) {
  return ingredients.flatMap(({ name, grams }) => {
    const spent = purchased.reduce((most, line) => {
      const [ingredient, amount] = line.split(' · ');
      return ingredient === name && amount ? Math.max(most, Number.parseInt(amount, 10) || 0) : most;
    }, 0);
    return grams > spent ? [gramsLine(name, grams - spent)] : [];
  });
}

export function changes(
  snapshot: MealSnapshot,
  people: number,
  extra: string,
  swaps: number[],
  cooked: string[],
  cookedPeople: Record<string, number> = {},
) {
  const prefs = preferences([], extra);
  for (const key of snapshot.avoid) prefs.blocked.add(key);
  const day: MenuDay = { date: snapshot.date, breakfast: [], lunch: [], dinner: [] };
  day[snapshot.slot] = [...snapshot.dishes];
  const notes: string[] = [];
  let error = prefs.unknown.length ? `无法识别：${prefs.unknown.join('、')}。请改用具体食材名。` : '';
  if (people !== snapshot.people) notes.push(`${snapshot.people} 人 → ${people} 人`);
  const additions = [...prefs.blocked].filter((key) => !snapshot.avoid.includes(key));
  if (additions.length) notes.push(`新增忌口：${additions.map((key) => foods[key][0]).join('、')}`);
  snapshot.dishes.forEach((dish, index) => {
    const conflicts = dish.ingredients.filter(([key]) => prefs.blocked.has(key)).map(([key]) => foods[key][0]);
    const iterations = (conflicts.length ? 1 : 0) + (swaps[index] ?? 0);
    if (!iterations || error) return;
    if (cooked.includes(dish.name)) {
      error = `「${dish.name}」已做好，与新忌口冲突，请为有忌口的家人另作安排。`;
      return;
    }
    for (let n = 0; n < iterations; n++) {
      const next = replaceDish(day, snapshot.slot, index, prefs);
      if (!next) {
        error = `「${dish.name}」暂无适合的替代菜，不会放宽忌口。`;
        return;
      }
      day[snapshot.slot][index] = next;
    }
    const after = day[snapshot.slot][index];
    if (after.name !== dish.name)
      notes.push(`${dish.name} → ${after.name}${conflicts.length ? `（避开${conflicts.join('、')}）` : ''}`);
  });
  const dishes = day[snapshot.slot];
  const names = new Map(snapshot.ingredients.map((item) => [item.key, item.name]));
  const ingredients = quantities(dishes, people, cookedPeople).map((item) => ({
    ...item,
    name: names.get(item.key) ?? item.name,
  }));
  const prior = new Map(snapshot.ingredients.map((item) => [item.key, item.grams]));
  const after = new Map(ingredients.map((item) => [item.key, item.grams]));
  const gramsDiff = Array.from(new Set([...prior.keys(), ...after.keys()])).flatMap((key) => {
    const before = prior.get(key) ?? 0;
    const now = after.get(key) ?? 0;
    return before === now ? [] : [`${foods[key][0]} ${before} → ${now} 克`];
  });
  const choice: MealChoice = {
    ref: refFor(snapshot),
    people,
    avoid: Array.from(prefs.blocked),
    dishes: dishes.map((dish) => dish.name),
    confirmed: true,
  };
  return { dishes, ingredients, notes, gramsDiff, error, choice };
}
