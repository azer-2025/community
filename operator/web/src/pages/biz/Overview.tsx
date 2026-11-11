import {
  Bot,
  ChevronRight,
  Cpu,
  Database,
  Handshake,
  HardDrive,
  type LucideIcon,
  Package,
  ShieldCheck,
  Users,
  Wallet,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/client';
import { HBars, LineChart } from '../../components/charts';
import { Card, press, useLoad } from '../../components/ui';
import { useSession } from '../../session';
import { BizHead, StatRow, yuan } from './kit';

/** 驾驶舱接口（自营智能体、合规） */
interface Dash {
  platform_ai_enabled: boolean;
  open_alerts: number;
  pending_feedback: number;
  supply: { online: number; gray: number };
}

interface Domain {
  name: string;
  icon: LucideIcon;
  path: string;
  module: string;
  kpis: [string, string][];
  todo?: string;
}

/** 七个业务运营板块 + 分润结算；数字和各板块页面里的一致 */
const DOMAINS: Domain[] = [
  {
    name: '用户运营',
    icon: Users,
    path: '/user/growth',
    module: 'users',
    kpis: [],
  },
  {
    name: '产品运营',
    icon: Package,
    path: '/product/pricing',
    module: 'products',
    kpis: [],
  },
  {
    name: '服务接入管理',
    icon: Handshake,
    path: '/service/dispatch',
    module: 'services',
    kpis: [],
  },
  {
    name: '智能体生态管理',
    icon: Bot,
    path: '/eco/listing',
    module: 'ecosystem',
    kpis: [],
  },
  {
    name: '模型与数据运营',
    icon: Database,
    path: '/model/release',
    module: 'models',
    kpis: [],
  },
  {
    name: 'Token 与算力运营',
    icon: Cpu,
    path: '/compute/quota',
    module: 'compute',
    kpis: [],
  },
  {
    name: '设备与资产运营',
    icon: HardDrive,
    path: '/device/monitor',
    module: 'devices',
    kpis: [],
  },
  {
    name: '分润与结算',
    icon: Wallet,
    path: '/finance/profit',
    module: 'finance',
    kpis: [],
  },
];

/** 闲时出租、算力利用率（/api/dashboard/compute） */
interface ComputeSum {
  util: number | null;
  suggest: string[];
  deals: number;
  deal_amount: number;
  last_period: string;
  last_income: number;
  waiting: number;
  to_lock: number;
  to_accept: number;
  running: number;
}

interface Todo {
  text: string;
  where: string;
  path: string;
  module: string;
  tone: 'danger' | 'warn' | 'solid';
}

/** 派单履约、入驻资质、分润与结算、客服投诉接了后端，这几块的数字和待办是实时算的 */
interface Summary {
  service?: {
    daily: { day: string; gmv: number }[];
    active: number;
    overdue: number;
    manual: number;
    open_complaints: number;
    last_gmv: number;
    last_orders: number;
    last_period: string;
    blocked: string[];
    off_duty: number;
    cert_todo: number;
    applying: number;
    trial_ready: string[];
  };
  care?: { open: number; new: number; late: number; visit: number; escalated: number };
  growth?: { total: number; mau: number; new_month: number };
  message?: { review: number; review_marketing: number; scheduled_today: number; reach: number; blocked: number };
  market?: {
    paid: number;
    promo_approve: number;
    promo_review: number;
    promo_live: number;
    event_approve: number;
    event_review: number;
    event_live: number;
    revisit_open: number;
    revisit_late: number;
    sat30: number | null;
  };
  pricing?: {
    changes?: { products_open: number; products_approve: number; compute_open: number; compute_approve: number };
    items?: number;
    quota?: { out: string[]; warn: string[]; used: number; last_plan: number; last_token: number };
  };
  eco?: {
    review: number;
    gray_ready: string[];
    verify: number;
    frozen: number;
    rules_notice: number;
    live: number;
    developers: number;
    bench_avg: number | null;
    review_evals: number;
  };
  devices?: {
    online: { total: number; down: number; rate: number | null };
    deployed: number;
    open: number;
    urgent: number;
    escalated: number;
    late: number;
    review: number;
    visit_late: number;
    api_down: string[];
    period: string;
    share: number;
  };
  md?: {
    models_live: number;
    models_gray: number;
    gray_ready: string[];
    models_safety: number;
    grants_approve: number;
    grants_todo: number;
    grants_paused: number;
    abnormal30: number;
    abnormal7: number;
    products_listed: number;
    products_review: number;
    data_period: string;
    data_revenue: number;
    assets_net: number;
    assets_cost: number;
  };
  finance?: {
    period: string;
    bill_total: number;
    disputes: number;
    unsent: number;
    diffs: number;
    to_approve: number;
    receivable: number;
  };
}

function liveTodos(m: Summary): Todo[] {
  const s = m.service;
  const f = m.finance;
  const c = m.care;
  const pc = m.pricing?.changes;
  const q = m.pricing?.quota;
  const e = m.eco;
  const mk = m.market;
  const dv = m.devices;
  const mg = m.message;
  const md = m.md;
  const t: (Todo | false)[] = [
    !!dv?.open && {
      text: `设备告警 ${dv.open} 条未关闭，其中紧急 ${dv.urgent} 条${dv.escalated ? `、已升级主管 ${dv.escalated} 条` : ''}`,
      where: '运维监控',
      path: '/device/monitor',
      module: 'devices',
      tone: dv.urgent || dv.late ? 'danger' : 'warn',
    },
    !!(dv?.review || dv?.visit_late) && {
      text: `设备绑定 ${dv.review} 单待人工审核${dv.visit_late ? `，${dv.visit_late} 户激活后超时没回访` : ''}`,
      where: '激活绑定',
      path: '/device/activation',
      module: 'devices',
      tone: 'solid',
    },
    !!dv?.api_down.length && {
      text: `资产方接口推送中断 ${dv.api_down.join('、')}，补推前对不了账`,
      where: '资产方对接',
      path: '/device/owners',
      module: 'devices',
      tone: 'warn',
    },
    !!md?.grants_paused && {
      text: `暂停中的数据授权 ${md.grants_paused} 条待整改复审${md.abnormal7 ? `；近 7 天异常访问 ${md.abnormal7} 次` : ''}`,
      where: '授权审计',
      path: '/model/audit',
      module: 'models',
      tone: 'danger',
    },
    !!md?.grants_approve && {
      text: `数据授权申请 ${md.grants_approve} 条待管理员审批`,
      where: '授权审计',
      path: '/model/audit',
      module: 'models',
      tone: 'solid',
    },
    !!md?.gray_ready.length && {
      text: `${md.gray_ready.join('、')} 灰度已达标，可以全量`,
      where: '模型上线',
      path: '/model/release',
      module: 'models',
      tone: 'solid',
    },
    !!mk?.revisit_late && {
      text: `满意度低分回访超过 24 小时没打 ${mk.revisit_late} 条`,
      where: '满意度',
      path: '/product/satisfaction',
      module: 'products',
      tone: 'danger',
    },
    !!(mk?.promo_approve || mk?.event_approve) && {
      text: `营销券 ${mk.promo_approve} 个、社区活动 ${mk.event_approve} 个待管理员审批`,
      where: mk.promo_approve ? '会员营销' : '活动策划',
      path: mk.promo_approve ? '/product/members' : '/product/campaigns',
      module: 'products',
      tone: 'solid',
    },
    !!(mk?.promo_review || mk?.event_review) && {
      text: `营销券 ${mk.promo_review} 个、社区活动 ${mk.event_review} 个已结束待复盘`,
      where: mk.promo_review ? '会员营销' : '活动策划',
      path: mk.promo_review ? '/product/members' : '/product/campaigns',
      module: 'products',
      tone: 'warn',
    },
    !!mg?.review && {
      text: `触达任务 ${mg.review} 个待审核${mg.review_marketing ? `（营销类 ${mg.review_marketing} 个）` : ''}`,
      where: '消息触达',
      path: '/user/messages',
      module: 'users',
      tone: 'solid',
    },
    !!c?.late && {
      text: `客服投诉超时 ${c.late} 件${c.escalated ? `；升级给主管的 ${c.escalated} 件` : ''}`,
      where: '客服投诉',
      path: '/user/complaints',
      module: 'users',
      tone: 'danger',
    },
    !!s?.overdue && {
      text: `派单履约超时 ${s.overdue} 单，要催单或改派`,
      where: '派单履约',
      path: '/service/dispatch',
      module: 'services',
      tone: 'danger',
    },
    !!s?.manual && {
      text: `${s.manual} 单系统派不出去，等人工指派`,
      where: '派单履约',
      path: '/service/dispatch',
      module: 'services',
      tone: 'danger',
    },
    !!s?.blocked.length && {
      text: `${s.blocked.join('、')} 证照有问题，已自动停派`,
      where: '资质核验',
      path: '/service/qualification',
      module: 'services',
      tone: 'danger',
    },
    !!s?.cert_todo && {
      text: `证照 ${s.cert_todo} 份核验不通过或待人工复核${s.off_duty ? `，${s.off_duty} 人停岗` : ''}`,
      where: '资质核验',
      path: '/service/qualification',
      module: 'services',
      tone: 'warn',
    },
    !!s?.trial_ready.length && {
      text: `${s.trial_ready.join('、')} 试运营已达标，可以转正`,
      where: '入驻审核',
      path: '/service/onboarding',
      module: 'services',
      tone: 'solid',
    },
    !!s?.applying && {
      text: `入驻申请 ${s.applying} 家在审核中`,
      where: '入驻审核',
      path: '/service/onboarding',
      module: 'services',
      tone: 'solid',
    },
    !!s?.open_complaints && {
      text: `服务商投诉 ${s.open_complaints} 起待判责`,
      where: '投诉处理',
      path: '/service/complaints',
      module: 'services',
      tone: 'warn',
    },
    !!(c?.new || c?.visit) && {
      text: `客服投诉 ${c.new} 件待分派、${c.visit} 件待回访`,
      where: '客服投诉',
      path: '/user/complaints',
      module: 'users',
      tone: 'warn',
    },
    !!q?.out.length && {
      text: `${q.out.join('、')} 本月额度已用完${q.warn.length ? `；${q.warn.join('、')} 过 80%` : ''}`,
      where: '套餐额度',
      path: '/compute/quota',
      module: 'compute',
      tone: 'warn',
    },
    !!pc?.products_approve && {
      text: `居民服务 / 套餐调价 ${pc.products_approve} 张待管理员审批`,
      where: '产品与套餐定价',
      path: '/product/pricing',
      module: 'products',
      tone: 'solid',
    },
    !!pc?.compute_approve && {
      text: `Token 调价 ${pc.compute_approve} 张待管理员审批`,
      where: 'Token 定价',
      path: '/compute/pricing',
      module: 'compute',
      tone: 'solid',
    },
    !!e?.review && {
      text: `智能体上架 ${e.review} 个待人工审核`,
      where: '上架审核',
      path: '/eco/listing',
      module: 'ecosystem',
      tone: 'solid',
    },
    !!e?.gray_ready.length && {
      text: `${e.gray_ready.join('、')} 灰度已达标，可以正式上架`,
      where: '上架审核',
      path: '/eco/listing',
      module: 'ecosystem',
      tone: 'solid',
    },
    !!e?.review_evals && {
      text: `效果评测 ${e.review_evals} 次待人工复核`,
      where: '效果评测',
      path: '/eco/eval',
      module: 'ecosystem',
      tone: 'solid',
    },
    !!e?.verify && {
      text: `开发者 ${e.verify} 个待认证审核`,
      where: '开发者管理',
      path: '/eco/developers',
      module: 'ecosystem',
      tone: 'solid',
    },
    !!f?.disputes && {
      text: `分润单有异议 ${f.disputes} 张，核实后重算`,
      where: '分润管理',
      path: '/finance/profit',
      module: 'finance',
      tone: 'warn',
    },
    !!f?.diffs && {
      text: `结算对账差异 ${f.diffs} 张，处理完才能审批`,
      where: '财务结算',
      path: '/finance/settle',
      module: 'finance',
      tone: 'warn',
    },
    !!f?.to_approve && {
      text: `结算单 ${f.to_approve} 张待审批`,
      where: '财务结算',
      path: '/finance/settle',
      module: 'finance',
      tone: 'solid',
    },
  ];
  return t.filter((x): x is Todo => !!x);
}

/** 闲时出租的待办：等撮合 / 锁定 / 验收的单子，建议挂出租的节点 */
function computeTodos(c: ComputeSum | null | undefined): Todo[] {
  if (!c) return [];
  const t: (Todo | false)[] = [
    !!(c.waiting || c.to_lock) && {
      text: `闲时出租 ${c.waiting} 单待撮合、${c.to_lock} 单撮合了待锁定`,
      where: '闲时出租撮合',
      path: '/compute/idle',
      module: 'compute',
      tone: 'solid',
    },
    !!c.to_accept && {
      text: `闲时出租 ${c.to_accept} 单跑完待需求方验收`,
      where: '闲时出租撮合',
      path: '/compute/idle',
      module: 'compute',
      tone: 'solid',
    },
    !!c.suggest.length && {
      text: `${c.suggest.join('、')} 社区负载低，建议挂闲时出租`,
      where: '算力利用率',
      path: '/compute/usage',
      module: 'compute',
      tone: 'solid',
    },
  ];
  return t.filter((x): x is Todo => !!x);
}

/** 全局看板：运营方的首页，一眼看全项目各板块状况和今天要处理的事。 */
export default function Overview() {
  const navigate = useNavigate();
  const { me } = useSession();
  const { data } = useLoad(() => api<Dash>('/api/dashboard'));
  const can = (m: string) => me.modules.includes(m);
  const hour = new Date().getHours();
  const hello = hour < 11 ? '早上好' : hour < 13 ? '中午好' : hour < 18 ? '下午好' : '晚上好';
  const sum = useLoad(() => api<Summary>('/api/finance/summary')).data ?? {};
  const s = sum.service;
  const f = sum.finance;
  const pc = sum.pricing?.changes;
  const qt = sum.pricing?.quota;
  const eco = sum.eco;
  const g = sum.growth;
  const mk = sum.market;
  // 闲时出租、算力利用率（有算力权限才取）
  const cp = useLoad(() => (can('compute') ? api<ComputeSum>('/api/dashboard/compute') : Promise.resolve(null))).data;
  const dv = sum.devices;
  const md = sum.md;
  const short = (v: number) => (v >= 10000 ? `¥${(v / 10000).toFixed(1)} 万` : yuan(v));
  // 两块接了后端的卡片用实时数字
  const domains = DOMAINS.filter((d) => can(d.module)).map((d) =>
    d.module === 'services'
      ? {
          ...d,
          kpis: [
            ['在途订单', s ? String(s.active) : '—'],
            ['超时', s ? String(s.overdue) : '—'],
            ['上月流水', s ? short(s.last_gmv) : '—'],
          ] as [string, string][],
          todo: s
            ? s.overdue || s.manual
              ? `超时 ${s.overdue} 单 · 待人工指派 ${s.manual} 单`
              : '履约正常'
            : undefined,
        }
      : d.module === 'users'
        ? {
            ...d,
            kpis: [
              ['注册居民', g ? g.total.toLocaleString('zh-CN') : '—'],
              ['月活', g ? g.mau.toLocaleString('zh-CN') : '—'],
              ['本月新增', g ? g.new_month.toLocaleString('zh-CN') : '—'],
            ] as [string, string][],
            todo:
              [
                sum.care ? `投诉在办 ${sum.care.open} 件 · 超时 ${sum.care.late} 件` : '',
                sum.message?.review ? `触达待审核 ${sum.message.review} 个` : '',
              ]
                .filter(Boolean)
                .join(' · ') || undefined,
          }
        : d.module === 'finance'
          ? {
              ...d,
              kpis: [
                ['上期应分润', f ? short(f.bill_total) : '—'],
                ['上期应收', f ? short(f.receivable) : '—'],
                ['对账差异', f ? `${f.diffs} 张` : '—'],
              ] as [string, string][],
              todo: f ? `分润异议 ${f.disputes} 张 · 待发出 ${f.unsent} 张` : undefined,
            }
          : d.module === 'products'
            ? {
                ...d,
                kpis: [
                  ['付费会员', mk ? String(mk.paid) : '—'],
                  ['近 30 天满意度', mk?.sat30 != null ? `${mk.sat30}` : '—'],
                  ['券 / 活动在进行', mk ? `${mk.promo_live} / ${mk.event_live}` : '—'],
                ] as [string, string][],
                todo:
                  [
                    pc?.products_approve ? `调价待审批 ${pc.products_approve} 张` : '',
                    mk?.revisit_open ? `待回访 ${mk.revisit_open} 条` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || undefined,
              }
            : d.module === 'compute'
              ? {
                  ...d,
                  kpis: [
                    ['本月 token', qt ? `${(qt.used / 1e8).toFixed(2)} 亿` : '—'],
                    ['上月 Token 计费', qt ? yuan(qt.last_token) : '—'],
                    ['本月闲时成交', cp ? `${cp.deals} 单` : '—'],
                  ] as [string, string][],
                  todo:
                    [
                      qt ? `额度用完 ${qt.out.length} 个 · 过 80% ${qt.warn.length} 个` : '',
                      cp?.util != null ? `昨日算力利用率 ${Math.round(cp.util * 100)}%` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || undefined,
                }
              : d.module === 'ecosystem'
                ? {
                    ...d,
                    kpis: [
                      ['第三方已上架', eco ? String(eco.live) : '—'],
                      ['已认证开发者', eco ? String(eco.developers) : '—'],
                      ['基准集准确率', eco?.bench_avg != null ? `${Math.round(eco.bench_avg * 100)}%` : '—'],
                    ] as [string, string][],
                    todo: eco ? `待审核上架 ${eco.review} 个 · 待认证 ${eco.verify} 个` : undefined,
                  }
                : d.module === 'devices'
                  ? {
                      ...d,
                      kpis: [
                        ['在线率', dv?.online.rate != null ? `${(dv.online.rate * 100).toFixed(1)}%` : '—'],
                        ['已投放设备', dv ? dv.deployed.toLocaleString('zh-CN') : '—'],
                        [dv ? `${Number(dv.period.slice(5))} 月应分成` : '上月应分成', dv ? short(dv.share) : '—'],
                      ] as [string, string][],
                      todo: dv ? `告警未关闭 ${dv.open} 条 · 紧急 ${dv.urgent} 条` : undefined,
                    }
                  : d.module === 'models'
                    ? {
                        ...d,
                        kpis: [
                          ['在用模型', md ? `${md.models_live}` : '—'],
                          ['数据产品上架', md ? String(md.products_listed) : '—'],
                          ['数据资产账面', md ? short(md.assets_net) : '—'],
                        ] as [string, string][],
                        todo: md ? `异常访问 ${md.abnormal30} 次 · 授权待审批 / 复审 ${md.grants_todo} 条` : undefined,
                      }
                    : d,
  );
  const todos = [...liveTodos(sum), ...computeTodos(cp)];
  // 平台收入（上月）：服务佣金按流水的 10%（服务商 85%、物业 5% 之外），其余按各模块的实时账；没有权限看的板块不列
  const income = (
    [
      s && { name: '服务佣金', value: Math.round(s.last_gmv * 0.1) },
      qt && { name: '套餐订阅', value: Math.round(qt.last_plan) },
      qt && { name: 'Token 计费', value: Math.round(qt.last_token) },
      cp && { name: '闲时出租', value: Math.round(cp.last_income) },
      md && { name: '数据产品', value: Math.round(md.data_revenue) },
    ].filter(Boolean) as { name: string; value: number }[]
  ).sort((x, y) => y.value - x.value);
  const month = s ? `${Number(s.last_period.slice(5))} 月` : '上月';
  const [all, setAll] = useState(false);

  return (
    <div className="page">
      <BizHead
        title={`${hello}，${me.name}`}
        sub={`数字社区运营方 · 全项目统筹 · ${new Date().toLocaleDateString('zh-CN')}`}
        live
      />
      <StatRow
        items={[
          {
            label: '注册居民',
            value: g ? g.total.toLocaleString('zh-CN') : '—',
            unit: '人',
            foot: g ? `本月新增 ${g.new_month.toLocaleString('zh-CN')} · 月活 ${g.mau.toLocaleString('zh-CN')}` : '',
          },
          {
            label: `${month}服务流水`,
            value: s ? short(s.last_gmv) : '—',
            foot: s ? `${s.last_orders} 单已完成的居民服务单` : '',
          },
          {
            label: `${month}平台收入`,
            value: yuan(
              income.reduce((a, i) => a + i.value, 0),
              true,
            ),
            foot: '佣金、订阅、Token、数据、算力',
          },
          {
            label: '今天待办',
            value: todos.length,
            unit: '项',
            foot: `其中紧急 ${todos.filter((t) => t.tone === 'danger').length} 项`,
          },
        ]}
      />

      <div className="grid g3 mt">
        {domains.map((d) => (
          <div key={d.name} className="card domain" {...press(() => navigate(d.path))}>
            <div className="domain-head">
              <span className="domain-ic">
                <d.icon size={17} />
              </span>
              <h3>{d.name}</h3>
              <ChevronRight size={16} className="muted" />
            </div>
            <div className="domain-kpis">
              {d.kpis.map(([k, v]) => (
                <div key={k}>
                  <span>{k}</span>
                  <strong className="num">{v}</strong>
                </div>
              ))}
            </div>
            {d.todo && (
              <div className="domain-todo">
                <span className="status-dot warn">{d.todo}</span>
              </div>
            )}
          </div>
        ))}
        {can('risk') && (
          <div className="card domain" {...press(() => navigate('/risk/alerts'))}>
            <div className="domain-head">
              <span className="domain-ic">
                <ShieldCheck size={17} />
              </span>
              <h3>合规与自营智能体</h3>
              <ChevronRight size={16} className="muted" />
            </div>
            <div className="domain-kpis">
              <div>
                <span>未处理告警</span>
                <strong className="num">{data?.open_alerts ?? '—'}</strong>
              </div>
              <div>
                <span>AI 反馈待分配</span>
                <strong className="num">{data?.pending_feedback ?? '—'}</strong>
              </div>
              <div>
                <span>在线智能体</span>
                <strong className="num">{data ? data.supply.online + data.supply.gray : '—'}</strong>
              </div>
            </div>
            <div className="domain-todo">
              {data && !data.platform_ai_enabled ? '全平台 AI 已紧急关停' : '实时数据 · 来自风控巡检'}
            </div>
          </div>
        )}
      </div>

      <div className="grid g-2-1 mt">
        <Card title="近 30 天服务流水" hint="每天完成（已评价）的居民服务单金额">
          <LineChart data={s?.daily ?? []} x="day" series={[{ key: 'gmv', label: '流水（元）' }]} height={300} />
        </Card>
        <Card title="今天要处理" hint={`${todos.length} 项`} flush>
          <ul className="list todo-list">
            {(all ? todos : todos.slice(0, 5)).map((t) => (
              <li key={t.text} className="clickable" {...press(() => navigate(t.path))}>
                <span className={`status-dot ${t.tone}`} />
                <div className="li-main">
                  <div className="li-title">{t.text}</div>
                  <div className="li-sub">{t.where}</div>
                </div>
                <ChevronRight size={15} className="muted" />
              </li>
            ))}
          </ul>
          {todos.length > 5 && (
            <div className="todo-more">
              <button className="link small" onClick={() => setAll(!all)}>
                {all ? '收起' : `还有 ${todos.length - 5} 项，展开`}
              </button>
            </div>
          )}
        </Card>
      </div>

      <div className="grid g2 mt">
        <Card title={`${month}平台收入构成`}>
          <HBars items={income} fmt={(v) => yuan(v, true)} />
        </Card>
        <Card title="钱怎么流" hint="分润与结算">
          <ol className="money-flow">
            <li>
              <b>居民下单付款</b>
              <span>服务流水先进平台账户</span>
            </li>
            <li>
              <b>按规则分润</b>
              <span>服务商按签约比例、物业 5%、渠道按单、开发者按分成规则、资产方按投放协议</span>
            </li>
            <li>
              <b>合作方门户确认</b>
              <span>对方确认或提异议，异议要重算</span>
            </li>
            <li>
              <b>三方对账、审批、打款</b>
              <span>平台流水、支付渠道、对方确认一致才付</span>
            </li>
          </ol>
          <div className="row mt">
            {can('finance') && (
              <>
                <button className="btn sm" onClick={() => navigate('/finance/profit')}>
                  分润管理
                </button>
                <button className="btn sm" onClick={() => navigate('/finance/settle')}>
                  财务结算
                </button>
              </>
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
