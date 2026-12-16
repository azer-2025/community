import { ApiError, api } from '../../api/client';

/** 营养菜谱接口（backend/app/routers/recipes.py，D-131）。按户共享。 */

export const BASE = '/s/recipes';
/** 排菜谱要二三十秒、写做法和识别要十几秒，比默认的 20 秒超时放宽 */
const SLOW = () => AbortSignal.timeout(120_000);

export interface Meta {
  conditions: Record<string, string>;
  condition_rules: Record<string, string>;
  meals: Record<MealKey, string>;
  limits: { members: number; name: number; allergies: number; fridge: number };
  custom: {
    name_max: number;
    servings_max: number;
    ingredients_max: number;
    ingredient_name_max: number;
    steps_max: number;
    step_max_length: number;
    amount_max: number;
    reference_foods: string[];
  };
  disclaimer: string;
  shop_link: string;
}

export type MealKey = 'breakfast' | 'lunch' | 'dinner';

export interface Member {
  id: number;
  name: string;
  conditions: string[];
  condition_names: string[];
  allergies: string;
}

export interface FridgeItem {
  id: number;
  name: string;
  amount: string;
  source: 'manual' | 'photo';
}

export interface Plan {
  id: number;
  start_on: string;
  days: ({ date: string } & Record<MealKey, string[]>)[];
  shopping: { name: string; amount: string; bought: boolean }[];
  note: string;
  /** 看过做法的菜 */
  cooked: string[];
  label: string;
  disclaimer: string;
  shop_link: string;
}

export interface DishDetail {
  name: string;
  ingredients: { name: string; amount: string }[];
  steps: string[];
  tips: string;
  nutrition: Nutrition;
  label: string;
  disclaimer: string;
}

export interface Nutrients {
  kcal: number;
  protein_g: number;
  fat_g: number;
  carbs_g: number;
}

export interface Nutrition {
  servings: number | null;
  ingredient_grams: number | null;
  total: Nutrients | null;
  per_serving: Nutrients | null;
  missing: string[];
}

export const UNITS = { g: '克', kg: '千克', ml: '毫升', piece: '个', tbsp: '汤匙', tsp: '茶匙' } as const;
export type Unit = keyof typeof UNITS;

export interface RecipeIngredient {
  name: string;
  amount: number;
  unit: Unit;
  grams?: number;
  per_100g?: Nutrients;
}

export interface CustomRecipeInput {
  name: string;
  servings: number;
  ingredients: RecipeIngredient[];
  steps: string[];
}

export interface CustomRecipeCard {
  id: number;
  name: string;
  servings: number;
  updated_at: string;
}

export interface CustomRecipe extends CustomRecipeInput, CustomRecipeCard {
  nutrition: Nutrition;
}

const MY_RECIPES_API = '/api/recipes/mine';

export const getMyRecipes = (page: number) =>
  api<{ items: CustomRecipeCard[]; has_more: boolean }>(`${MY_RECIPES_API}?page=${page}`);
export const getMyRecipe = (id: string) => api<CustomRecipe>(`${MY_RECIPES_API}/${id}`);
export const createMyRecipe = (body: CustomRecipeInput) =>
  api<CustomRecipe>(MY_RECIPES_API, { method: 'POST', json: body });
export const updateMyRecipe = (id: string, body: CustomRecipeInput) =>
  api<CustomRecipe>(`${MY_RECIPES_API}/${id}`, { method: 'PUT', json: body });
export const deleteMyRecipe = (id: string) => api<void>(`${MY_RECIPES_API}/${id}`, { method: 'DELETE' });

export interface Seen {
  name: string;
  amount: string;
  /** 冰箱里已经有了 */
  have: boolean;
}

export const getMeta = () => api<Meta>('/api/recipes/meta');
// 居民导航栈会保留底页。档案或冰箱在子页保存后通知底页重新读取，不在事件里传个人资料。
export const kitchenChanged = new EventTarget();
function invalidate<T>(result: T) {
  kitchenChanged.dispatchEvent(new Event('change'));
  return result;
}
export const getMembers = () => api<Member[]>('/api/recipes/members');
export const addMember = (body: { name: string; conditions: string[]; allergies: string }) =>
  api<Member>('/api/recipes/members', { method: 'POST', json: body }).then(invalidate);
export const updateMember = (id: number, body: { name: string; conditions: string[]; allergies: string }) =>
  api<Member>(`/api/recipes/members/${id}`, { method: 'PUT', json: body }).then(invalidate);
export const deleteMember = (id: number) =>
  api<void>(`/api/recipes/members/${id}`, { method: 'DELETE' }).then(invalidate);
export const getFridge = () => api<FridgeItem[]>('/api/recipes/fridge');
export const addFridge = (items: { name: string; amount: string }[], source: 'manual' | 'photo' = 'manual') =>
  api<FridgeItem[]>('/api/recipes/fridge', { method: 'POST', json: { items, source } }).then(invalidate);
export const deleteFridge = (id: number) =>
  api<void>(`/api/recipes/fridge/${id}`, { method: 'DELETE' }).then(invalidate);
export const scanFridge = (fileId: number) =>
  api<{ items: Seen[]; label: string }>('/api/recipes/fridge/scan', {
    method: 'POST',
    json: { file_id: fileId },
    signal: SLOW(),
  });
export const getLatest = () => api<{ plan: Plan | null }>('/api/recipes/plans/latest');
export const getPlan = (id: string) => api<Plan>(`/api/recipes/plans/${id}`);
export const makePlan = () => api<Plan>('/api/recipes/plans', { method: 'POST', signal: SLOW() });
export const setBought = (id: number, bought: string[]) =>
  api<Plan>(`/api/recipes/plans/${id}/shopping`, { method: 'PUT', json: { bought } });
export const getDish = (planId: string, name: string) =>
  api<DishDetail>(`/api/recipes/plans/${planId}/dish`, { method: 'POST', json: { name }, signal: SLOW() });

interface UploadForm {
  id: number;
  url: string;
  fields: Record<string, string>;
}

/** 传一张冰箱照片：申请直传表单 → 浏览器直传对象存储，返回文件编号。 */
export async function uploadPhoto(blob: Blob): Promise<number> {
  const form = await api<UploadForm>('/api/recipes/uploads', {
    method: 'POST',
    json: { filename: 'fridge.jpg', content_type: 'image/jpeg', size: blob.size },
  });
  const body = new FormData();
  for (const [k, v] of Object.entries(form.fields)) body.append(k, v);
  body.append('file', blob, 'fridge.jpg');
  const sent = await fetch(form.url, { method: 'POST', body }).catch(() => {
    throw new ApiError(0, '网络断了，照片没传上去');
  });
  if (!sent.ok) throw new ApiError(sent.status, '照片没传上去，请重拍');
  return form.id;
}

/** 2026-11-12 → 周四 / 11.12 */
export function weekday(day: string) {
  const [y, m, d] = day.split('-').map(Number);
  return { w: `周${'日一二三四五六'[new Date(y, m - 1, d).getDay()]}`, md: `${m}.${d}` };
}

export function todayCn() {
  return new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);
}
