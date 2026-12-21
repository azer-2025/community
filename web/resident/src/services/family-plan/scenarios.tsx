import {
  Activity,
  BookOpen,
  CalendarCheck2,
  Camera,
  CarFront,
  Check,
  ChevronRight,
  FileHeart,
  FileText,
  Gift,
  HeartPulse,
  Home,
  Image,
  Mic,
  Palette,
  PenLine,
  Pill,
  Plus,
  ReceiptText,
  ShoppingBag,
  Split,
  Stethoscope,
  Utensils,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { type ComponentType, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import ActionSheet from './ActionSheet';
import type { Plan, TaskInput } from './action-api';
import './scenarios.css';

export type PlanCategory = 'meal' | 'health' | 'trip' | 'home' | 'kids' | 'life';
export type Tone = 'amber' | 'coral' | 'blue' | 'green' | 'purple' | 'pink';

type IconComp = ComponentType<{ size?: number; strokeWidth?: number; className?: string; 'aria-hidden'?: boolean }>;

export interface ScenarioDef {
  id: PlanCategory;
  name: string;
  subtitle: string;
  phrase: string;
  defaultTitle: string;
  defaultPeople: number;
  tone: Tone;
  icon: IconComp;
  defaultServices: string[];
  defaultChecklist: string[];
  taskTemplates: readonly { title: string; hoursBefore: number }[];
}

export const PLAN_SCENARIOS: readonly ScenarioDef[] = [
  {
    id: 'meal',
    name: '聚餐做饭',
    subtitle: '菜谱 · 买菜 · 分账',
    phrase: '周六晚上六点，四个人在家吃，提前安排买菜和备菜。',
    defaultTitle: '周末家宴',
    defaultPeople: 4,
    tone: 'amber',
    icon: Utensils,
    defaultServices: ['recipes', 'select', 'ledger-split', 'ledger-add'],
    defaultChecklist: [],
    taskTemplates: [
      { title: '按清单采购食材', hoursBefore: 3 },
      { title: '备菜和布置餐桌', hoursBefore: 1 },
      { title: '做饭并开饭', hoursBefore: 0.25 },
    ],
  },
  {
    id: 'health',
    name: '健康陪诊',
    subtitle: '档案 · 用药 · 问诊',
    phrase: '明天上午九点，陪家人去医院复查，带上医保卡和病历。',
    defaultTitle: '陪家人复查',
    defaultPeople: 2,
    tone: 'coral',
    icon: HeartPulse,
    defaultServices: ['health-archive', 'medication', 'health', 'chronic', 'report'],
    defaultChecklist: ['医保卡', '身份证', '既往病历', '常用药清单'],
    taskTemplates: [
      { title: '确认挂号与就诊时间', hoursBefore: 12 },
      { title: '准备医保卡与病历资料', hoursBefore: 1.5 },
      { title: '陪同就诊并记录医嘱', hoursBefore: 0 },
    ],
  },
  {
    id: 'trip',
    name: '出行接送',
    subtitle: '证件照 · 相册 · 记账',
    phrase: '周日下午两点，一家三口出门游玩，提前收拾随身物品。',
    defaultTitle: '周末家庭出行',
    defaultPeople: 3,
    tone: 'blue',
    icon: CarFront,
    defaultServices: ['idphoto', 'album', 'memoir', 'ledger-add'],
    defaultChecklist: ['身份证', '充电宝', '雨伞', '水杯'],
    taskTemplates: [
      { title: '确认出发时间与路线', hoursBefore: 4 },
      { title: '核对随身物品与证件', hoursBefore: 1 },
      { title: '出发接送并报平安', hoursBefore: 0 },
    ],
  },
  {
    id: 'home',
    name: '居家采购',
    subtitle: '缴费 · 优选 · 报修',
    phrase: '周六上午十点，整理家里并采购日用品，顺便核对本月账单。',
    defaultTitle: '居家整理与采购',
    defaultPeople: 2,
    tone: 'green',
    icon: Home,
    defaultServices: ['bills', 'select', 'repair', 'ledger-add'],
    defaultChecklist: ['家庭常备耗材', '垃圾袋', '清洁用品'],
    taskTemplates: [
      { title: '核对水电物业与待办', hoursBefore: 3 },
      { title: '整理采购清单与居家报修', hoursBefore: 1.5 },
      { title: '统一采购或完成整理', hoursBefore: 0 },
    ],
  },
  {
    id: 'kids',
    name: '亲子学习',
    subtitle: '规划 · 错题 · 作业 · 口语',
    phrase: '今晚七点，陪孩子完成作业并复习错题，顺便练一段英语口语。',
    defaultTitle: '晚间作业与复习',
    defaultPeople: 2,
    tone: 'purple',
    icon: BookOpen,
    defaultServices: ['learning-plan', 'study', 'essay', 'speaking'],
    defaultChecklist: ['作业本', '错题本', '文具'],
    taskTemplates: [
      { title: '确认今晚学习规划便签', hoursBefore: 1 },
      { title: '准备作业与错题资料', hoursBefore: 0.5 },
      { title: '完成作业批改与口语练习', hoursBefore: 0 },
    ],
  },
  {
    id: 'life',
    name: '纪念日活动',
    subtitle: '相册 · 回忆 · 绘画',
    phrase: '周六晚上七点，五个人一起过生日，准备蛋糕和拍照留念。',
    defaultTitle: '家庭纪念日',
    defaultPeople: 4,
    tone: 'pink',
    icon: Gift,
    defaultServices: ['album', 'memoir', 'drawing', 'select', 'ledger-split'],
    defaultChecklist: ['礼物或贺卡', '拍照设备'],
    taskTemplates: [
      { title: '确认时间与参与家人', hoursBefore: 12 },
      { title: '准备礼物或所需用品', hoursBefore: 2 },
      { title: '现场活动并拍照存册', hoursBefore: 0 },
    ],
  },
];

export const SCENARIO_MAP: Record<PlanCategory, ScenarioDef> = Object.fromEntries(
  PLAN_SCENARIOS.map((s) => [s.id, s]),
) as Record<PlanCategory, ScenarioDef>;

export function inferCategory(text: string, hasDishes = false): PlanCategory {
  if (hasDishes) return 'meal';
  const t = text.trim();
  if (/医院|复查|体检|看病|吃药|用药|陪诊|诊所|牙科|疫苗|挂号|医嘱|康复|慢病/u.test(t)) return 'health';
  if (/接送|接人|开车|出行|游玩|旅游|高铁|机场|车站|公园|野餐|接外|接爷|接奶|接孩|接爸|接妈/u.test(t)) return 'trip';
  if (/孩子|作业|绘本|读书|复习|学情|口语|补习|家长会|幼儿园|上学|放学|亲子|学习/u.test(t)) return 'kids';
  if (/生日|周年|纪念日|蛋糕|礼物|宠物|猫|狗|遛狗|聚会|派对|庆祝/u.test(t)) return 'life';
  if (/缴费|水电|物业|大扫除|保洁|维修|快递|收纳|鞋柜|整理|日用品|家务|换季|账单/u.test(t)) return 'home';
  if (/吃|饭|聚餐|家宴|做饭|火锅|饺子|烧烤|早餐|午餐|晚餐|买菜|备菜|菜谱|开饭/u.test(t)) return 'meal';
  return 'home';
}

export function inferTitle(text: string, category: PlanCategory): string {
  const t = text.trim();
  if (!t) return SCENARIO_MAP[category].defaultTitle;
  if (/生日|蛋糕/u.test(t)) return '生日聚会';
  if (/饺子/u.test(t)) return '一起包饺子';
  if (/火锅/u.test(t)) return '家庭火锅';
  if (/复查/u.test(t)) return '陪家人复查';
  if (/体检/u.test(t)) return '家庭体检';
  if (/疫苗/u.test(t)) return '接种疫苗';
  if (/大扫除/u.test(t)) return '全家大扫除';
  if (/绘本/u.test(t)) return '亲子绘本阅读';
  if (/遛狗|宠物|猫|狗/u.test(t)) return '宠物照料安排';
  // 去掉开头常见时间与人数口语，保留简洁主题
  const cleaned = t
    .replace(
      /^(?:今天|今晚|明天|明晚|后天|本?周末|这?周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}[日号]?|20\d{2}[年/-]\d{1,2}[月/-]\d{1,2}[日号]?)[\s，,]*/u,
      '',
    )
    .replace(/^(?:凌晨|早上|上午|早晨|中午|下午|傍晚|晚上)[\s，,]*/u, '')
    .replace(
      /^(?:\d{1,2}:\d{2}|[\d零一二两三四五六七八九十]{1,3}点(?:半|[\d零一二两三四五六七八九十]{1,3}分)?)[\s，,]*/u,
      '',
    )
    .replace(/^(?:一家)?[\d零一二两三四五六七八九十]{1,2}(?:个|位)?人[\s，,]*/u, '')
    .split(/[，,。！？；;]/u)[0]
    ?.trim();
  if (cleaned && cleaned.length >= 2 && cleaned.length <= 18) return cleaned;
  return SCENARIO_MAP[category].defaultTitle;
}

export function buildScenarioTasks(category: PlanCategory, assigneeId: number, atIso: string): TaskInput[] {
  const base = Date.parse(atIso);
  const now = Date.now();
  const span = Math.max(60_000, base - now);
  const templates = SCENARIO_MAP[category].taskTemplates;
  return templates.map((tpl) => {
    const offset = tpl.hoursBefore <= 0 ? 0 : Math.min(tpl.hoursBefore * 3600_000, span * 0.75);
    const dueMs = Math.max(now + 60_000, base - offset);
    return {
      title: tpl.title,
      assignee_id: assigneeId,
      due: new Date(Math.min(dueMs, base)).toISOString(),
    };
  });
}

export interface ServiceContext {
  planId?: string;
  title: string;
  at: string;
  people: number;
  category: PlanCategory;
}

export interface LinkedServiceDef {
  id: string;
  name: string;
  desc: string;
  to: (ctx: ServiceContext) => string;
  state?: (ctx: ServiceContext) => unknown;
  tone: Tone;
  icon: IconComp;
}

function stableNegId(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return -(2000000 + (Math.abs(h) % 900000));
}

function spentDayOf(at: string): string {
  if (at && /^\d{4}-\d{2}-\d{2}/.test(at)) return at.slice(0, 10);
  const d = new Date(Date.now() + 8 * 3600_000);
  return d.toISOString().slice(0, 10);
}

export const SERVICE_CATALOG: readonly LinkedServiceDef[] = [
  { id: 'recipes', name: '智能菜谱', desc: '挑菜看做法', to: () => '/s/recipes/', tone: 'amber', icon: Utensils },
  { id: 'select', name: '社区优选', desc: '生鲜日用直采', to: () => '/s/select/', tone: 'green', icon: ShoppingBag },
  {
    id: 'ledger-split',
    name: 'AA 分账',
    desc: '按人头平摊费用',
    to: (ctx) => `/s/ledger/split/entry-${stableNegId(ctx.planId || ctx.title || 'plan')}`,
    state: (ctx) => ({
      entry: {
        id: stableNegId(ctx.planId || ctx.title || 'plan'),
        kind: 'expense' as const,
        amount_fen: 0,
        category: ctx.category === 'meal' ? 'food' : 'other',
        category_name: SCENARIO_MAP[ctx.category].name,
        merchant: ctx.title || '家庭安排',
        note: `家庭规划 · ${ctx.people} 人`,
        spent_on: spentDayOf(ctx.at),
        source: 'manual' as const,
        source_name: '家庭规划',
        by: '我',
      },
    }),
    tone: 'coral',
    icon: Split,
  },
  {
    id: 'ledger-add',
    name: '生活记账',
    desc: '记一笔家庭开销',
    to: () => '/s/ledger/add',
    tone: 'amber',
    icon: Wallet,
  },
  { id: 'bills', name: '生活缴费', desc: '水电物业账单', to: () => '/s/bills/', tone: 'blue', icon: ReceiptText },
  {
    id: 'health-archive',
    name: '健康档案',
    desc: '病历与过敏史',
    to: () => '/s/health-archive/',
    tone: 'coral',
    icon: FileHeart,
  },
  { id: 'medication', name: '用药提醒', desc: '核对服药计划', to: () => '/s/medication/', tone: 'coral', icon: Pill },
  {
    id: 'health',
    name: 'AI 问诊',
    desc: '症状初筛与就医建议',
    to: () => '/s/health/',
    tone: 'coral',
    icon: Stethoscope,
  },
  { id: 'chronic', name: '慢病管理', desc: '血压血糖趋势记录', to: () => '/s/chronic/', tone: 'green', icon: Activity },
  { id: 'report', name: '报告解读', desc: '拍检查单解读', to: () => '/s/report/', tone: 'blue', icon: FileText },
  { id: 'repair', name: '报事报修', desc: '物业维修预约', to: () => '/demo/tickets', tone: 'amber', icon: Wrench },
  {
    id: 'learning-plan',
    name: '学习规划',
    desc: '每日学科便签',
    to: () => '/s/learning-plan/',
    tone: 'blue',
    icon: CalendarCheck2,
  },
  { id: 'study', name: '错题回顾', desc: '拍照讲题与错题本', to: () => '/s/study/', tone: 'purple', icon: BookOpen },
  { id: 'essay', name: '作业批改', desc: '拍作文逐段点评', to: () => '/s/essay/', tone: 'amber', icon: PenLine },
  { id: 'speaking', name: '口语练习', desc: '英语场景对话', to: () => '/s/speaking/', tone: 'green', icon: Mic },
  { id: 'album', name: 'AI 相册', desc: '存合影与老照片', to: () => '/s/album/', tone: 'pink', icon: Image },
  { id: 'memoir', name: '家族回忆录', desc: '留存珍贵时刻', to: () => '/s/memoir/', tone: 'pink', icon: Gift },
  { id: 'drawing', name: 'AI 绘画', desc: '创作家庭插画', to: () => '/s/drawing/', tone: 'purple', icon: Palette },
  { id: 'idphoto', name: '证件照', desc: '一键制作电子证件照', to: () => '/s/idphoto/', tone: 'blue', icon: Camera },
];

const SERVICE_MAP: Record<string, LinkedServiceDef> = Object.fromEntries(SERVICE_CATALOG.map((s) => [s.id, s]));

const PLAN_META_STORE = 'hys-family-plan-meta-v1';

export interface PlanMeta {
  category: PlanCategory;
  serviceIds: string[];
}

function readAllMeta(): Record<string, PlanMeta> {
  try {
    const raw = localStorage.getItem(PLAN_META_STORE);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, PlanMeta>) : {};
  } catch {
    return {};
  }
}

export function savePlanMeta(planId: string, meta: PlanMeta) {
  try {
    const all = readAllMeta();
    all[planId] = meta;
    localStorage.setItem(PLAN_META_STORE, JSON.stringify(all));
  } catch {
    // ignore storage quota errors
  }
}

export function resolvePlanMeta(plan: Pick<Plan, 'id' | 'title' | 'dishes' | 'meal'>): PlanMeta {
  const saved = readAllMeta()[plan.id];
  if (saved && SCENARIO_MAP[saved.category]) {
    return {
      category: saved.category,
      serviceIds: saved.serviceIds.filter((id) => Boolean(SERVICE_MAP[id])),
    };
  }
  const hasDishes = Boolean(plan.meal || plan.dishes.length > 0);
  const category = inferCategory(plan.title, hasDishes);
  return { category, serviceIds: [...SCENARIO_MAP[category].defaultServices] };
}

/** 联动服务卡片区块（支持点击带上下文直达，以及在草稿/详情页自由增删关联服务） */
export function LinkedServicesCard({
  serviceIds,
  ctx,
  editable = false,
  onChange,
  title = '联动服务',
}: {
  serviceIds: string[];
  ctx: ServiceContext;
  editable?: boolean;
  onChange?: (next: string[]) => void;
  title?: string;
}) {
  const navigate = useNavigate();
  const [pickerOpen, setPickerOpen] = useState(false);

  const items = serviceIds.map((id) => SERVICE_MAP[id]).filter((s): s is LinkedServiceDef => Boolean(s));

  const toggleService = (id: string) => {
    if (!onChange) return;
    if (serviceIds.includes(id)) onChange(serviceIds.filter((x) => x !== id));
    else onChange([...serviceIds, id]);
  };

  return (
    <section className="fps-wrap" aria-label={title}>
      <div className="fps-head">
        <h3>{title}</h3>
        {editable && onChange && (
          <button type="button" className="fps-add-btn" onClick={() => setPickerOpen(true)}>
            <Plus size={13} strokeWidth={2.5} aria-hidden />
            关联更多
          </button>
        )}
      </div>

      {items.length > 0 ? (
        <div className="fps-grid">
          {items.map((svc) => {
            const Icon = svc.icon;
            return (
              <div key={svc.id} className="fps-card">
                <button
                  type="button"
                  className="fps-card-btn"
                  onClick={() => navigate(svc.to(ctx), svc.state ? { state: svc.state(ctx) } : undefined)}
                >
                  <span className={`fps-tile is-${svc.tone}`} aria-hidden="true">
                    <Icon size={18} strokeWidth={2.1} />
                  </span>
                  <span className="fps-copy">
                    <b>{svc.name}</b>
                    <small>{svc.desc}</small>
                  </span>
                  {!editable && <ChevronRight size={14} className="fps-arrow" aria-hidden />}
                </button>
                {editable && onChange && (
                  <button
                    type="button"
                    className="fps-rm"
                    aria-label={`移除 ${svc.name}`}
                    onClick={() => toggleService(svc.id)}
                  >
                    <X size={13} strokeWidth={2.4} aria-hidden />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <p className="fps-empty">暂未关联其他服务，可按需添加。</p>
      )}

      {pickerOpen && editable && onChange && (
        <ActionSheet
          title="关联其他服务"
          subtitle="勾选后会展示在本条安排中，方便一键跳转"
          maple
          returnFocus={() => null}
          onClose={() => setPickerOpen(false)}
        >
          <div className="fps-picker-grid">
            {SERVICE_CATALOG.map((svc) => {
              const Icon = svc.icon;
              const on = serviceIds.includes(svc.id);
              return (
                <button
                  key={svc.id}
                  type="button"
                  className={`fps-pick-item${on ? ' is-on' : ''}`}
                  aria-pressed={on}
                  onClick={() => toggleService(svc.id)}
                >
                  <span className={`fps-tile is-${svc.tone}`} aria-hidden="true">
                    <Icon size={18} strokeWidth={2.1} />
                  </span>
                  <span className="fps-copy">
                    <b>{svc.name}</b>
                    <small>{svc.desc}</small>
                  </span>
                  <span className={`fps-pick-check${on ? ' is-on' : ''}`} aria-hidden="true">
                    {on && <Check size={12} strokeWidth={3} />}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="fps-picker-foot">
            <button type="button" className="fps-done-btn" onClick={() => setPickerOpen(false)}>
              完成（已选 {serviceIds.length} 项）
            </button>
          </div>
        </ActionSheet>
      )}
    </section>
  );
}
