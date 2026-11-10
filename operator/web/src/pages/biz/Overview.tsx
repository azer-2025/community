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
    kpis: [
      ['在用模型', '6'],
      ['数据产品上架', '5'],
      ['数据资产入表', '¥78.6 万'],
    ],
    todo: '异常访问 4 次',
  },
  {
    name: 'Token 与算力运营',
    icon: Cpu,
    path: '/compute/quota',
    module: 'compute',
    kpis: [
      ['本月 token', '8.97 亿'],
      ['综合毛利率', '62%'],
      ['闲时成交', '6 单'],
    ],
    todo: '额度用完 3 个客户',
  },
  {
    name: '设备与资产运营',
    icon: HardDrive,
    path: '/device/monitor',
    module: 'devices',
    kpis: [
      ['在线率', '96.3%'],
      ['已投放设备', '918'],
      ['本月应分成', '¥8.1 万'],
    ],
    todo: '告警未关闭 7 条',
  },
  {
    name: '分润与结算',
    icon: Wallet,
    path: '/finance/profit',
    module: 'finance',
    kpis: [],
  },
];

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
  const t: (Todo | false)[] = [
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

/** 其余板块的待办（演示数据），按急迫程度排 */
const TODOS: Todo[] = [
  {
    text: '设备告警 7 条未关闭，其中紧急 4 条',
    where: '运维监控',
    path: '/device/monitor',
    module: 'devices',
    tone: 'danger',
  },
  { text: '授权审计发现异常访问 4 次', where: '授权审计', path: '/model/audit', module: 'models', tone: 'danger' },
];

/** 平台收入构成：服务佣金、套餐订阅、Token 计费按实时数据算，数据产品、闲时出租是演示数据 */
const INCOME = [
  { name: '服务佣金', value: 84030 },
  { name: '数据产品', value: 48000 },
  { name: '套餐订阅', value: 46400 },
  { name: '闲时出租', value: 23520 },
  { name: 'Token 计费', value: 16100 },
];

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
            todo: sum.care ? `投诉在办 ${sum.care.open} 件 · 超时 ${sum.care.late} 件` : undefined,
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
                    ['闲时成交', '6 单'],
                  ] as [string, string][],
                  todo: qt ? `额度用完 ${qt.out.length} 个 · 过 80% ${qt.warn.length} 个` : undefined,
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
                : d,
  );
  const todos = [...liveTodos(sum), ...TODOS.filter((t) => can(t.module))];
  // 平台收入：服务佣金按上月流水的 10%（服务商 85%、物业 5% 之外），其余几项是演示数据
  const income = INCOME.map((x) =>
    x.name === '服务佣金' && s
      ? { ...x, value: Math.round(s.last_gmv * 0.1) }
      : x.name === '套餐订阅' && qt
        ? { ...x, value: Math.round(qt.last_plan) }
        : x.name === 'Token 计费' && qt
          ? { ...x, value: Math.round(qt.last_token) }
          : x,
  );
  const month = s ? `${Number(s.last_period.slice(5))} 月` : '上月';
  const [all, setAll] = useState(false);

  return (
    <div className="page">
      <BizHead
        title={`${hello}，${me.name}`}
        sub={`数字社区运营方 · 全项目统筹 · ${new Date().toLocaleDateString('zh-CN')}`}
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
              <span>服务商按签约比例、物业 5%、渠道按单、开发者 70%、资产方 40%</span>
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
