import { api } from '../../api/client';
import { isLocalFamilyBrowser } from './local-browser';
import type { PlanTask } from './tasks';

export interface FamilyPlan {
  id: number;
  plan_on: string;
  title: string;
  content: string;
  created_at: string;
  updated_at: string;
  tasks?: PlanTask[];
}

export interface FamilyPlanInput {
  plan_on: string;
  title: string;
  content: string;
}

export const BASE = '/s/family-plan';
const API = '/api/family-plans';
const DEMO_KEY = 'community-family-plans-demo-v1';
export const DEMO_UPDATE = 'community-family-plans-demo-updated';
export const isFamilyPlanDemo = () =>
  import.meta.env.DEV && import.meta.env.VITE_FAMILY_PLAN_DEMO === '1' && isLocalFamilyBrowser();

type DemoPlan = FamilyPlan & { request_key?: string };
function loadLocal(): DemoPlan[] {
  const saved = localStorage.getItem(DEMO_KEY);
  if (saved !== null) {
    const data: unknown = JSON.parse(saved);
    if (!Array.isArray(data)) throw new Error('本机测试数据格式有误');
    return data as DemoPlan[];
  }
  const examples = [
    [-2, '玄关收纳整理', '一起整理鞋柜，把换季用品装箱。'],
    [1, '周末家庭采购', '买本周食材、酸奶和日用品；出发前核对清单。'],
    [4, '一起吃顿饭', '提前确认到场人数，分工买菜和准备餐桌。'],
    [8, '家庭照片整理', '每人选三张照片，汇总进家庭相册。'],
  ] as const;
  const now = new Date().toISOString();
  const data = examples.map(([offset, title, content], i) => {
    const day = new Date(today());
    day.setUTCDate(day.getUTCDate() + offset);
    return { id: i + 1, plan_on: day.toISOString().slice(0, 10), title, content, created_at: now, updated_at: now };
  });
  localStorage.setItem(DEMO_KEY, JSON.stringify(data));
  return data;
}
function writeLocal(items: DemoPlan[]) {
  localStorage.setItem(DEMO_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(DEMO_UPDATE));
}
const find = (list: DemoPlan[], id: string) => {
  const plan = list.find((item) => String(item.id) === id);
  if (!plan) throw new Error('这条计划已不存在');
  return plan;
};

export async function listPlans() {
  if (!isFamilyPlanDemo()) return api<{ items: FamilyPlan[] }>(API);
  const items = loadLocal();
  return { items: items.sort((a, b) => b.plan_on.localeCompare(a.plan_on) || b.id - a.id) };
}
export async function getPlan(id: string) {
  return isFamilyPlanDemo() ? find(loadLocal(), id) : api<FamilyPlan>(`${API}/${id}`);
}
export async function createPlan(body: FamilyPlanInput & { request_key: string }) {
  if (!isFamilyPlanDemo()) return api<FamilyPlan>(API, { method: 'POST', json: body });
  const all = loadLocal();
  const existing = all.find((row) => row.request_key === body.request_key);
  if (existing) return existing;
  const time = new Date().toISOString();
  const id = Math.max(Date.now(), ...all.map((p) => p.id + 1));
  const row = { ...body, id, created_at: time, updated_at: time };
  writeLocal([...all, row]);
  return row;
}
export async function updatePlan(id: string, body: FamilyPlanInput) {
  if (!isFamilyPlanDemo()) return api<FamilyPlan>(`${API}/${id}`, { method: 'PUT', json: body });
  const all = loadLocal();
  const entry = find(all, id);
  const row = { ...entry, ...body, updated_at: new Date().toISOString() };
  writeLocal(all.map((item) => (item.id === row.id ? row : item)));
  return row;
}
export function saveDemoTasks(id: string, tasks: PlanTask[]) {
  if (!isFamilyPlanDemo()) throw new Error('待办仅在本机演示，不能写入云端');
  const all = loadLocal();
  const entry = find(all, id);
  const updated = { ...entry, tasks, updated_at: new Date().toISOString() };
  writeLocal(all.map((row) => (row.id === entry.id ? updated : row)));
  return updated;
}

export async function deletePlan(id: string) {
  if (!isFamilyPlanDemo()) return api<void>(`${API}/${id}`, { method: 'DELETE' });
  const all = loadLocal();
  const entry = find(all, id);
  writeLocal(all.filter((item) => item.id !== entry.id));
}

export const today = () => new Date(Date.now() + 8 * 3600_000).toISOString().slice(0, 10);

export function dateText(day: string) {
  const [year, month, date] = day.split('-').map(Number);
  const weekday = '日一二三四五六'[new Date(year, month - 1, date).getDay()];
  return `${year}年${month}月${date}日 周${weekday}`;
}

export function requestKey() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `plan-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
