import { api } from '../../api/client';
import type { MealKey } from './api';
import type { Dish, Food } from './cookbook';
import type { BoughtAmounts, MenuDay } from './planner';

export type MenuVersion = { recipeId: string; version: number };
export type MealRef = MenuVersion & { date: string; slot: MealKey };
export type MealSnapshot = MealRef & {
  people: number;
  avoid: Food[];
  dishes: Dish[];
  ingredients: { name: string; key: Food; grams: number }[];
  bought: BoughtAmounts;
};
export type MenuInput = { days: MenuDay[]; people: number; avoid: Food[]; bought: BoughtAmounts };

const URL_BASE = '/api/family-action/menus';
const privateRequest = { mode: 'same-origin', redirect: 'error', cache: 'no-store' } as const;

export const getMeal = ({ recipeId, version, date, slot }: MealRef) =>
  api<MealSnapshot>(
    `${URL_BASE}/${encodeURIComponent(recipeId)}/${version}?${new URLSearchParams({ date, slot })}`,
    privateRequest,
  );

export const listMeals = (date: string, slot: MealKey) =>
  api<MealSnapshot[]>(`${URL_BASE}?${new URLSearchParams({ date, slot })}`, privateRequest);

export function saveMenu(input: MenuInput, base?: MenuVersion) {
  const names = (dishes: Dish[]) => dishes.map((dish) => dish.name);
  const days = input.days.map(({ date, breakfast, lunch, dinner }) => ({
    date,
    breakfast: names(breakfast),
    lunch: names(lunch),
    dinner: names(dinner),
  }));
  return api<MenuVersion>(URL_BASE, {
    ...privateRequest,
    method: 'POST',
    json: { days, people: input.people, avoid: input.avoid, bought: input.bought, base },
  });
}

// 仅限本机家庭行动单开启时。不能把未发布的菜谱导向无引用能力的旧表单。
export async function mealLinkAvailable() {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(window.location.hostname)) return false;
  const res = await fetch('/openapi.json', {
    ...privateRequest,
    credentials: 'omit',
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error('暂时无法检查家庭规划');
  const spec = await res.json();
  return !!spec.paths?.[URL_BASE]?.post;
}

export function mealHref({ recipeId, version, date, slot }: MealRef) {
  return `/s/family-plan/new?${new URLSearchParams({ recipe: recipeId, version: String(version), on: date, slot })}`;
}
