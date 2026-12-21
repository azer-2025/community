import type { NavigateFunction } from 'react-router-dom';

/** 统一数据来源分类（对应 <SourceBadge /> 四种低饱和粉彩玻璃徽章） */
export type SourceKind = 'ai' | 'link' | 'api' | 'local';

export interface SourceMeta {
  kind: SourceKind;
  /** 简短来源名，如「智能菜谱」「慢病管理」「AI 生成」 */
  label: string;
  /** 若为跨服务联动，点击徽章可直接跳回源页面 */
  to?: string;
}

export interface ButlerHandoff {
  prompt: string;
  source: SourceMeta;
  at: number;
}

export interface PlanDraft {
  title: string;
  content: string;
  planOn?: string;
  source: SourceMeta;
}

export interface SelectHandoff {
  items: string[];
  source: SourceMeta;
}

export const BUTLER_HANDOFF_EVENT = 'hys:butler-handoff';
const BUTLER_HANDOFF_STORE = 'hys.link.butler.v1';
const PLAN_DRAFT_STORE = 'hys.link.plan-draft.v1';
const HEALTH_SOURCE_STORE = 'hys.link.health-src.v1';
const SELECT_HANDOFF_STORE = 'hys.link.select.v1';
const ENTITY_SOURCE_STORE = 'hys.link.entity-sources.v1';

function readJson<T>(store: string): T | null {
  try {
    const raw = localStorage.getItem(store);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(store: string, value: unknown) {
  try {
    if (value === null) localStorage.removeItem(store);
    else localStorage.setItem(store, JSON.stringify(value));
  } catch {
    // 忽略隐私模式配额限制
  }
}

/** 带着当前页面上下文与来源跳去 AI 管家（/demo/） */
export function askButler(navigate: NavigateFunction, payload: { prompt: string; source: SourceMeta }) {
  const detail: ButlerHandoff = { ...payload, at: Date.now() };
  writeJson(BUTLER_HANDOFF_STORE, detail);
  window.dispatchEvent(new CustomEvent<ButlerHandoff>(BUTLER_HANDOFF_EVENT, { detail }));
  navigate('/demo/');
}

export function peekButlerHandoff(): ButlerHandoff | null {
  const data = readJson<ButlerHandoff>(BUTLER_HANDOFF_STORE);
  if (!data || Date.now() - data.at > 10 * 60_000) return null;
  return data;
}

export function clearButlerHandoff() {
  writeJson(BUTLER_HANDOFF_STORE, null);
}

/** 带着预填内容与来源跳去家庭规划新建页 */
export function sendToFamilyPlan(navigate: NavigateFunction, draft: PlanDraft) {
  writeJson(PLAN_DRAFT_STORE, draft);
  navigate('/s/family-plan/new');
}

export function consumePlanDraft(): PlanDraft | null {
  const data = readJson<PlanDraft>(PLAN_DRAFT_STORE);
  if (data) writeJson(PLAN_DRAFT_STORE, null);
  return data;
}

/** 带着来源跳去 AI 问诊并自动预填/发送 */
export function sendToHealthAsk(navigate: NavigateFunction, payload: { prompt: string; source: SourceMeta }) {
  writeJson(HEALTH_SOURCE_STORE, payload.source);
  navigate(`/s/health/ask?q=${encodeURIComponent(payload.prompt)}`);
}

export function consumeHealthSource(): SourceMeta | null {
  const data = readJson<SourceMeta>(HEALTH_SOURCE_STORE);
  if (data) writeJson(HEALTH_SOURCE_STORE, null);
  return data;
}

/** 带着待备食材列表跳去社区优选 */
export function sendToSelect(navigate: NavigateFunction, payload: SelectHandoff) {
  writeJson(SELECT_HANDOFF_STORE, payload);
  navigate('/s/select/');
}

export function peekSelectHandoff(): SelectHandoff | null {
  return readJson<SelectHandoff>(SELECT_HANDOFF_STORE);
}

export function clearSelectHandoff() {
  writeJson(SELECT_HANDOFF_STORE, null);
}

/** 为跨服务创建的实体记录来源（如 fp:12 -> 来自智能菜谱），最多保留 200 条 */
export function setEntitySource(entityKey: string, source: SourceMeta) {
  const map = readJson<Record<string, SourceMeta>>(ENTITY_SOURCE_STORE) ?? {};
  map[entityKey] = source;
  const keys = Object.keys(map);
  if (keys.length > 200) {
    for (const old of keys.slice(0, keys.length - 200)) delete map[old];
  }
  writeJson(ENTITY_SOURCE_STORE, map);
}

export function getEntitySource(entityKey: string): SourceMeta | null {
  const map = readJson<Record<string, SourceMeta>>(ENTITY_SOURCE_STORE);
  return map?.[entityKey] ?? null;
}

export interface LedgerDraft {
  amount: string;
  category?: string;
  merchant?: string;
  note?: string;
  spentOn?: string;
  source: SourceMeta;
}

export interface ComplaintDraft {
  title?: string;
  body?: string;
  source: SourceMeta;
}

const LEDGER_DRAFT_STORE = 'hys.link.ledger-draft.v1';
const COMPLAINT_DRAFT_STORE = 'hys.link.complaint-draft.v1';

/** 带着金额、商户与来源跳去生活记账「记一笔」 */
export function sendToLedger(navigate: NavigateFunction, draft: LedgerDraft) {
  writeJson(LEDGER_DRAFT_STORE, draft);
  navigate('/s/ledger/add');
}

export function consumeLedgerDraft(): LedgerDraft | null {
  const data = readJson<LedgerDraft>(LEDGER_DRAFT_STORE);
  if (data) writeJson(LEDGER_DRAFT_STORE, null);
  return data;
}

/** 带着工单/案情摘要与来源跳去投诉建议 */
export function sendToComplaint(navigate: NavigateFunction, draft: ComplaintDraft) {
  writeJson(COMPLAINT_DRAFT_STORE, draft);
  navigate('/s/complaints/');
}

export function consumeComplaintDraft(): ComplaintDraft | null {
  const data = readJson<ComplaintDraft>(COMPLAINT_DRAFT_STORE);
  if (data) writeJson(COMPLAINT_DRAFT_STORE, null);
  return data;
}

export interface LearningPlanDraft {
  title: string;
  focus?: string;
  subject?: 'chinese' | 'math' | 'english';
  day?: 'today' | 'tomorrow';
  minutes?: number;
  source: SourceMeta;
}

const LEARNING_DRAFT_STORE = 'hys.link.learning-draft.v1';

/** 带着标题、目标、学科与来源跳去学习规划并自动打开新建便签 */
export function sendToLearningPlan(navigate: NavigateFunction, draft: LearningPlanDraft) {
  writeJson(LEARNING_DRAFT_STORE, draft);
  navigate('/s/learning-plan/');
}

export function consumeLearningPlanDraft(): LearningPlanDraft | null {
  const data = readJson<LearningPlanDraft>(LEARNING_DRAFT_STORE);
  if (data) writeJson(LEARNING_DRAFT_STORE, null);
  return data;
}

export interface LegalDraft {
  text: string;
  scene?: string;
  source: SourceMeta;
}

const LEGAL_DRAFT_STORE = 'hys.link.legal-draft.v1';

/** 带着案情摘要与来源跳去法律咨询并预填输入框 */
export function sendToLegal(navigate: NavigateFunction, draft: LegalDraft) {
  writeJson(LEGAL_DRAFT_STORE, draft);
  navigate('/s/legal/', { state: { legalDraft: draft } });
}

export function consumeLegalDraft(): LegalDraft | null {
  const data = readJson<LegalDraft>(LEGAL_DRAFT_STORE);
  if (data) writeJson(LEGAL_DRAFT_STORE, null);
  return data;
}
