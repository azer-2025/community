import {
  ArrowLeft,
  BarChart3,
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  ClipboardList,
  Droplets,
  HelpCircle,
  KeyRound,
  MessageCircle,
  Phone,
  Plus,
  ReceiptText,
  RefreshCw,
  Search,
  Sparkles,
  Thermometer,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { type UploadedPhoto, uploadPhoto } from '../api/uploads';
import { AppleDisclosure, Sk, Skeleton, shrinkPhoto } from '../components';
import { AppleChipGroup } from '../components/AppleChipGroup';
import { AppleSelect } from '../components/ApplePickers';
import { askButler, sendToComplaint, sendToFamilyPlan, sendToLedger } from '../lib/link-bus';
import { BillsGlassMenu, type BillsMenuItem, BillsSheet } from '../services/bills/BillsUi';
import '../services/bills/bills.css';
import { type DemoTicket, type DemoTickets, demoApi } from './api';
import { useHome } from './DemoApp';
import { shortTime, useToast } from './ui';
import './tickets.css';

const POLL_MS = 4000;
const STEPS = ['提交', '派单', '上门', '完工'] as const;
const OPEN = ['pending', 'assigned', 'processing', 'accepting'];
const CATEGORIES = ['管道漏水', '电路照明', '门窗锁具', '空调暖通', '电梯公区', '其他报修'] as const;
const URGENCIES: { value: 'normal' | 'urgent' | 'critical'; label: string }[] = [
  { value: 'normal', label: '一般' },
  { value: 'urgent', label: '紧急' },
  { value: 'critical', label: '特急' },
];
const SK_KEYS = ['s1', 's2', 's3'] as const;

type ViewTab = 'projects' | 'review';

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'open', label: '进行中' },
  { value: 'accepting', label: '待验收' },
  { value: 'done', label: '已完成' },
];

const WORKER_PASTELS = [
  { bg: '#DBEAFE', fg: '#1D4ED8' },
  { bg: '#DCFCE7', fg: '#15803D' },
  { bg: '#F3E8FF', fg: '#7E22CE' },
  { bg: '#FCE7F3', fg: '#BE185D' },
  { bg: '#E0E7FF', fg: '#4338CA' },
] as const;

function workerTone(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return WORKER_PASTELS[h % WORKER_PASTELS.length];
}

function heroGradientOf(category: string): string {
  if (/水|管|漏/.test(category)) return 'linear-gradient(155deg, #e5f1ff 0%, #f3f8ff 100%)';
  if (/电|灯|照/.test(category)) return 'linear-gradient(155deg, #e4f4d8 0%, #f4faee 100%)';
  if (/门|窗|锁/.test(category)) return 'linear-gradient(155deg, #f0e7ff 0%, #f8f4ff 100%)';
  if (/暖|冷|空调|热/.test(category)) return 'linear-gradient(155deg, #ffe7ec 0%, #fff4f6 100%)';
  if (/电梯|公区|楼道/.test(category)) return 'linear-gradient(155deg, #e5e8ff 0%, #f3f5ff 100%)';
  return 'linear-gradient(155deg, #eaf5df 0%, #f6faf1 100%)';
}

function stepOf(status: string): number {
  if (status === 'pending') return 0;
  if (status === 'assigned') return 1;
  if (status === 'processing') return 2;
  return 3;
}

function progressText(t: DemoTicket): string {
  if (t.status === 'pending') return `物业正在安排师傅 · ${shortTime(t.due_at)}前`;
  if (t.status === 'assigned') return `${t.worker || '师傅'}已接单 · ${shortTime(t.due_at)}前`;
  if (t.status === 'processing') return `${t.worker || '师傅'}正在处理`;
  if (t.status === 'accepting') return `${t.worker || '师傅'}已完工，待确认`;
  if (t.status === 'done') return `${shortTime(t.finished_at)}完工${t.worker ? ` · ${t.worker}` : ''}`;
  return '已关闭';
}

function catToneOf(category: string): { bg: string; fg: string } {
  if (/水|管|漏/.test(category)) return { bg: '#DBEAFE', fg: '#1D4ED8' };
  if (/电|灯|照/.test(category)) return { bg: '#FEF3C7', fg: '#B45309' };
  if (/门|窗|锁/.test(category)) return { bg: '#F3E8FF', fg: '#7E22CE' };
  if (/暖|冷|空调|热/.test(category)) return { bg: '#FFE4E6', fg: '#BE123C' };
  if (/电梯|公区|楼道/.test(category)) return { bg: '#E0E7FF', fg: '#4338CA' };
  if (/保洁|卫生|绿/.test(category)) return { bg: '#DCFCE7', fg: '#15803D' };
  return { bg: '#FFEDD5', fg: '#C2410C' };
}

function CatIcon({ category, size = 19 }: { category: string; size?: number }) {
  const p = { size, strokeWidth: 2 };
  if (/水|管|漏/.test(category)) return <Droplets {...p} />;
  if (/电|灯|照/.test(category)) return <Zap {...p} />;
  if (/门|窗|锁/.test(category)) return <KeyRound {...p} />;
  if (/暖|冷|空调|热/.test(category)) return <Thermometer {...p} />;
  if (/电梯|公区|楼道/.test(category)) return <Building2 {...p} />;
  if (/保洁|卫生|绿/.test(category)) return <Sparkles {...p} />;
  return <Wrench {...p} />;
}

function CatAvatar({ category, size = 42, muted = false }: { category: string; size?: number; muted?: boolean }) {
  const tone = catToneOf(category);
  return (
    <span
      className="tk-cat-av"
      style={{
        width: size,
        height: size,
        background: muted ? '#F4F4F5' : tone.bg,
        color: muted ? '#71717A' : tone.fg,
      }}
      aria-hidden="true"
    >
      <CatIcon category={category} size={Math.round(size * 0.45)} />
    </span>
  );
}

function StepTrack({ status }: { status: string }) {
  const isOpen = OPEN.includes(status);
  const step = stepOf(status);
  return (
    <section className="tk-track" aria-label="处理阶段">
      {STEPS.map((s, k) => {
        const done = k < step || !isOpen;
        const cur = isOpen && k === step;
        return (
          <div key={s} className={`tk-track-step${done ? ' is-done' : ''}${cur ? ' is-cur' : ''}`}>
            {k > 0 && <i className={`tk-track-line${k <= step || !isOpen ? ' is-on' : ''}`} aria-hidden="true" />}
            <i className="tk-track-node" aria-hidden="true">
              {done ? <Check size={11} strokeWidth={3} /> : k + 1}
            </i>
            <span>{s}</span>
          </div>
        );
      })}
    </section>
  );
}

/** 报事报修（/demo/tickets）：1:1 复刻 Vesper Workspace 双视图（我的报修 + 柔彩工单详情 + 工单总览） */
export function Tickets({ back }: { back: () => void }) {
  const [data, setData] = useState<DemoTickets | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<ViewTab>('projects');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [reviewMonth, setReviewMonth] = useState<'cur' | 'prev'>('cur');
  const [selected, setSelected] = useState<DemoTicket | null>(null);
  const [creating, setCreating] = useState(false);
  const [draftCat, setDraftCat] = useState<string>(CATEGORIES[0]);
  const [helpOpen, setHelpOpen] = useState(false);

  const nav = useNavigate();
  const toast = useToast();
  const { reload } = useHome();

  const load = useCallback(() => {
    demoApi.tickets().then(
      (d) => {
        setData(d);
        setError('');
        setSelected((cur) => (cur ? (d.items.find((x) => x.id === cur.id) ?? cur) : null));
      },
      (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)),
    );
  }, []);

  useEffect(() => {
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      window.clearInterval(timer);
      reload();
    };
  }, [load, reload]);

  const allItems = data?.items ?? [];
  const q = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    return allItems.filter((t) => {
      if (statusFilter === 'open' && !OPEN.includes(t.status)) return false;
      if (statusFilter === 'accepting' && t.status !== 'accepting') return false;
      if (statusFilter === 'done' && OPEN.includes(t.status)) return false;
      if (!q) return true;
      return (
        t.title.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        (t.worker || '').toLowerCase().includes(q) ||
        t.no.toLowerCase().includes(q)
      );
    });
  }, [allItems, statusFilter, q]);

  const openItems = useMemo(() => filtered.filter((t) => OPEN.includes(t.status)), [filtered]);
  const doneItems = useMemo(() => filtered.filter((t) => !OPEN.includes(t.status)), [filtered]);
  const allOpen = useMemo(() => allItems.filter((t) => OPEN.includes(t.status)), [allItems]);
  const allDone = useMemo(() => allItems.filter((t) => !OPEN.includes(t.status)), [allItems]);

  const openCreate = (cat: string = CATEGORIES[0]) => {
    setDraftCat(cat);
    setCreating(true);
  };

  const statusLabel = (s: string) => data?.status_labels[s] ?? s;

  const menuItems: BillsMenuItem[] = [
    {
      key: 'new',
      label: '发起新报修',
      icon: <Plus size={17} strokeWidth={2.2} />,
      onClick: () => openCreate(),
    },
    {
      key: 'refresh',
      label: '刷新进度',
      icon: <RefreshCw size={16} strokeWidth={2} />,
      onClick: () => {
        load();
        toast('已刷新工单进度');
      },
    },
    {
      key: 'chat',
      label: '带工单问 AI 管家',
      icon: <MessageCircle size={16} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => {
        const latest = data?.items[0];
        askButler(nav, {
          prompt: latest
            ? `我有一条报修工单「${latest.title}」（当前状态：${statusLabel(latest.status)}），帮我看看接下来怎么跟进或先怎么应急处理。`
            : '家里遇到水电或门窗小故障，报修前我需要注意哪些安全事项？',
          source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
        });
      },
    },
    ...(data?.items[0]
      ? [
          {
            key: 'plan',
            label: '最新工单进家庭规划',
            icon: <Sparkles size={16} strokeWidth={2} />,
            onClick: () => {
              const latest = data.items[0];
              sendToFamilyPlan(nav, {
                title: `跟进报修 · ${latest.title}`,
                content: `工单 ${latest.no}，当前状态：${statusLabel(latest.status)}${latest.worker ? `，负责师傅：${latest.worker}` : ''}。${latest.events[0]?.note || '请留意物业师傅上门联系。'}`,
                source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
              });
            },
          },
        ]
      : []),
    {
      key: 'help',
      label: '报修说明',
      icon: <HelpCircle size={16} strokeWidth={2} />,
      onClick: () => setHelpOpen(true),
    },
  ];

  // 工单总览（Sprint Review）计算：本月实数 + 上月对比
  const curTotal = Math.max(allItems.length, 6);
  const curDone = allDone.length;
  const prevTotal = 8;
  const prevDone = 8;
  const revTotal = reviewMonth === 'cur' ? curTotal : prevTotal;
  const revDone = reviewMonth === 'cur' ? curDone : prevDone;
  const revOpen = Math.max(0, revTotal - revDone);
  const revPct = revTotal > 0 ? Math.round((revDone / revTotal) * 100) : 100;
  const ringR = 26;
  const ringC = 2 * Math.PI * ringR;
  const ringOffset = ringC * (1 - Math.max(0.06, Math.min(1, revPct / 100)));

  return (
    <div className="dm-page bl-page tk-page tk-v-page">
      {/* ① 顶部极简栏：列表态返回系统，详情态返回工单列表 */}
      {selected ? (
        <header className="tk-v-top">
          <button type="button" className="tk-v-back-link" onClick={() => setSelected(null)}>
            <ChevronLeft size={18} strokeWidth={2.3} />
            <span>全部工单</span>
          </button>
          <BillsGlassMenu items={menuItems} />
        </header>
      ) : (
        <header className="tk-v-top">
          <button type="button" className="tk-v-circle" aria-label="返回" onClick={back}>
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>
          <div className="tk-v-top-r">
            <button type="button" className="tk-v-new-pill" onClick={() => openCreate()}>
              <Plus size={15} strokeWidth={2.4} />
              <span>报修</span>
            </button>
            <BillsGlassMenu items={menuItems} />
          </div>
        </header>
      )}

      <div className="tk-scroll tk-v-scroll">
        {error && <div className="tk-err">刷新失败：{error}</div>}

        {selected ? (
          /* ==================== 详情视图（1:1 复刻视频 Core Platform 柔彩 Hero + Milestones） ==================== */
          <div key={selected.id} className="tk-v-detail tk-in" style={{ '--i': 0 } as CSSProperties}>
            <section className="tk-v-hero" style={{ background: heroGradientOf(selected.category) }}>
              <span className="tk-v-hero-ic" style={{ color: catToneOf(selected.category).fg }} aria-hidden="true">
                <CatIcon category={selected.category} size={22} />
              </span>
              <span className="tk-v-hero-kicker">
                {selected.category} · {selected.no}
              </span>
              <h1>{selected.title}</h1>
              <p>{selected.events[0]?.note || progressText(selected)}</p>
              <div className="tk-v-hero-foot">
                <div className="tk-v-hero-who">
                  <span
                    className="tk-v-av"
                    style={{
                      background: workerTone(selected.worker || '物业').bg,
                      color: workerTone(selected.worker || '物业').fg,
                    }}
                  >
                    {Array.from(selected.worker || '物')[0]}
                  </span>
                  <span>{selected.worker ? `${selected.worker} · 负责师傅` : '物业调度中'}</span>
                </div>
                <span className="tk-v-hero-pill">{statusLabel(selected.status)}</span>
              </div>
            </section>

            <section className="tk-v-ms">
              <h3>处理里程碑</h3>
              <ol className="tk-v-ms-list">
                {STEPS.map((label, idx) => {
                  const isOpen = OPEN.includes(selected.status);
                  const step = stepOf(selected.status);
                  const done = idx < step || !isOpen;
                  const cur = isOpen && idx === step;
                  const ev = selected.events[STEPS.length - 1 - idx];
                  return (
                    <li key={label} className={`tk-v-ms-item${done ? ' is-done' : cur ? ' is-cur' : ''}`}>
                      <span className="tk-v-ms-ic" aria-hidden="true">
                        {done ? <CheckCircle2 size={17} strokeWidth={2.3} /> : <Circle size={15} strokeWidth={2.4} />}
                      </span>
                      <div className="tk-v-ms-tx">
                        <small>{done ? '已完成' : cur ? '当前阶段' : '待进行'}</small>
                        <b>{label}</b>
                        <p>
                          {ev?.note ||
                            (idx === 0
                              ? '居民提交报修，系统自动分配工单号'
                              : idx === 1
                                ? `${selected.worker || '值班师傅'}接单响应`
                                : idx === 2
                                  ? '师傅上门检修并现场处理故障'
                                  : '故障排除，等待居民确认验收')}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ol>

              <button
                type="button"
                className="tk-v-outcome-link"
                onClick={() => {
                  setSelected(null);
                  setView('review');
                }}
              >
                查看本月履约总览 →
              </button>
            </section>

            {/* 快捷联动操作条 */}
            <div className="tk-v-detail-acts">
              <button
                type="button"
                className="tk-v-act-glass"
                onClick={() => toast(selected.worker ? `演示版：拨打${selected.worker}的电话` : '物业正在安排师傅')}
              >
                <Phone size={15} strokeWidth={2.2} />
                联系师傅
              </button>
              <button
                type="button"
                className="tk-v-act-glass"
                onClick={() =>
                  askButler(nav, {
                    prompt: `帮我看一下报修工单「${selected.title}」（${statusLabel(selected.status)}），下一步怎么跟进？`,
                    source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
                  })
                }
              >
                <Sparkles size={15} strokeWidth={2.2} />问 AI 管家
              </button>
              <button
                type="button"
                className="tk-v-act-glass"
                onClick={() =>
                  sendToLedger(nav, {
                    amount: '',
                    note: `报修费用 · ${selected.title}`,
                    source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
                  })
                }
              >
                <ReceiptText size={15} strokeWidth={2.2} />
                记维修费
              </button>
            </div>
          </div>
        ) : view === 'projects' ? (
          /* ==================== 视图 1：我的报修（1:1 复刻视频 Projects） ==================== */
          <div key="v-projects" className="tk-v-body tk-in" style={{ '--i': 0 } as CSSProperties}>
            <div className="tk-v-head">
              <small>物业服务 · 实时追踪</small>
              <h1>我的报修</h1>
            </div>

            {/* 搜索框 + 液态玻璃状态筛选 */}
            <div className="tk-v-filter-row">
              <div className="tk-v-search">
                <Search size={16} strokeWidth={2.1} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索工单、地点或师傅…"
                  aria-label="搜索报修工单"
                />
                {query && (
                  <button type="button" className="tk-v-clear" aria-label="清空" onClick={() => setQuery('')}>
                    <X size={13} strokeWidth={2.4} />
                  </button>
                )}
              </div>
              <div className="tk-v-status-sel">
                <AppleSelect
                  value={statusFilter}
                  onChange={setStatusFilter}
                  ariaLabel="按状态筛选"
                  options={STATUS_FILTER_OPTIONS}
                />
              </div>
            </div>

            {/* 快捷分类胶囊条（点选直接发单，不占整屏高度） */}
            <section className="tk-v-quick-strip" aria-label="快捷报修分类">
              {CATEGORIES.map((cat) => (
                <button key={cat} type="button" className="tk-v-qchip" onClick={() => openCreate(cat)}>
                  <CatIcon category={cat} size={14} />
                  <span>{cat}</span>
                </button>
              ))}
            </section>

            {!data && !error ? (
              <Skeleton style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {SK_KEYS.map((k) => (
                  <Sk key={k} w="100%" h={82} r={20} />
                ))}
              </Skeleton>
            ) : (
              <>
                {openItems.length > 0 && (
                  <section className="tk-v-group">
                    <div className="tk-v-group-head">
                      <h3>进行中</h3>
                      <span>{openItems.length}</span>
                    </div>
                    <div className="tk-v-card-list">
                      {openItems.map((t) => {
                        const tone = catToneOf(t.category);
                        const wTone = workerTone(t.worker || '物业');
                        return (
                          <button key={t.id} type="button" className="tk-v-row-card" onClick={() => setSelected(t)}>
                            <span
                              className="tk-v-squircle"
                              style={{ background: tone.bg, color: tone.fg }}
                              aria-hidden="true"
                            >
                              <CatIcon category={t.category} size={20} />
                            </span>
                            <div className="tk-v-row-tx">
                              <b>{t.title}</b>
                              <small>{t.worker ? `${t.worker} · ${t.category}` : `${t.category} · 待派单`}</small>
                              <em>下一步：{progressText(t)}</em>
                            </div>
                            <span
                              className="tk-v-av"
                              style={{ background: wTone.bg, color: wTone.fg }}
                              aria-hidden="true"
                            >
                              {Array.from(t.worker || '物')[0]}
                            </span>
                            <ChevronRight size={16} className="tk-v-chev" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {doneItems.length > 0 && (
                  <section className="tk-v-group">
                    <div className="tk-v-group-head">
                      <h3>已完成</h3>
                      <span>{doneItems.length}</span>
                    </div>
                    <div className="tk-v-card-list">
                      {doneItems.map((t) => {
                        const wTone = workerTone(t.worker || '物业');
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className="tk-v-row-card is-done"
                            onClick={() => setSelected(t)}
                          >
                            <span
                              className="tk-v-squircle"
                              style={{ background: '#F2F2F7', color: '#6E6E73' }}
                              aria-hidden="true"
                            >
                              <CatIcon category={t.category} size={20} />
                            </span>
                            <div className="tk-v-row-tx">
                              <b>{t.title}</b>
                              <small>{t.worker ? `${t.worker} · ${t.category}` : t.category}</small>
                              <em>{progressText(t)}</em>
                            </div>
                            <span
                              className="tk-v-av"
                              style={{ background: wTone.bg, color: wTone.fg }}
                              aria-hidden="true"
                            >
                              {Array.from(t.worker || '物')[0]}
                            </span>
                            <ChevronRight size={16} className="tk-v-chev" aria-hidden="true" />
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {openItems.length === 0 && doneItems.length === 0 && (
                  <div className="tk-v-empty">
                    <b>没有找到符合条件的工单</b>
                    <small>点上方「+ 报修」或快捷分类即可快速发起</small>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          /* ==================== 视图 2：工单总览（1:1 复刻视频 Sprint Review） ==================== */
          <div key="v-review" className="tk-v-body tk-in" style={{ '--i': 0 } as CSSProperties}>
            <div className="tk-v-head">
              <small>物业服务 · 月度履约</small>
              <h1>工单总览</h1>
            </div>

            {/* 柔彩完成率环形 Hero 卡（随 11月 / 12月 切换丝滑变色） */}
            <section className={`tk-v-rev-hero${reviewMonth === 'prev' ? ' is-prev' : ''}`}>
              <div className="tk-v-rev-l">
                <small>{reviewMonth === 'cur' ? '2026年12月 · 本月周期' : '2026年11月 · 上月归档'}</small>
                <h2>
                  已办结 {revDone} / {revTotal} 单
                </h2>
                <span>{revOpen > 0 ? `${revOpen} 单处理中` : '全部工单已按期闭环'}</span>
              </div>
              <div className="tk-v-rev-ring">
                <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
                  <circle className="tk-v-ring-bg" cx="32" cy="32" r={ringR} />
                  <circle
                    className="tk-v-ring-fg"
                    cx="32"
                    cy="32"
                    r={ringR}
                    strokeDasharray={ringC}
                    strokeDashoffset={ringOffset}
                  />
                </svg>
                <b>{revPct}%</b>
              </div>
            </section>

            {/* 月度履约点阵卡（点击切换 11月 / 12月，1:1 复刻 Sprint history） */}
            <section className="tk-v-sec-card">
              <div className="tk-v-sec-top">
                <h3>月度履约</h3>
                <span>已办结 / 总数</span>
              </div>
              <button
                type="button"
                className={`tk-v-hist-row${reviewMonth === 'prev' ? ' is-on' : ''}`}
                onClick={() => setReviewMonth('prev')}
              >
                <span className="tk-v-hist-name">11月</span>
                <span className="tk-v-dots" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                    <i key={i} className="is-done" />
                  ))}
                </span>
                <small>8 / 8</small>
              </button>
              <button
                type="button"
                className={`tk-v-hist-row${reviewMonth === 'cur' ? ' is-on' : ''}`}
                onClick={() => setReviewMonth('cur')}
              >
                <span className="tk-v-hist-name">12月</span>
                <span className="tk-v-dots" aria-hidden="true">
                  {Array.from({ length: curTotal }, (_, idx) => idx + 1).map((n) => (
                    <i key={`cur-${n}`} className={n <= curDone ? 'is-done' : ''} />
                  ))}
                </span>
                <small>
                  {curDone} / {curTotal}
                </small>
              </button>
              <div className="tk-v-legend">
                <span>
                  <i className="is-done" /> 已办结
                </span>
                <span>
                  <i /> 处理中
                </span>
              </div>
            </section>

            {/* 当前待办列表（1:1 复刻 Still open） */}
            <section className="tk-v-sec-card">
              <div className="tk-v-sec-top">
                <h3>当前待办</h3>
                <span>{allOpen.length} 单</span>
              </div>
              {allOpen.length === 0 ? (
                <p className="tk-v-open-empty">当前没有积压工单</p>
              ) : (
                <div className="tk-v-open-list">
                  {allOpen.map((t) => (
                    <button key={t.id} type="button" className="tk-v-open-row" onClick={() => setSelected(t)}>
                      <span className="tk-v-open-dot" aria-hidden="true" />
                      <b>{t.title}</b>
                      <small>{t.category}</small>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 可丝滑展开的已办结工单（1:1 复刻 Shipped work） */}
            <AppleDisclosure title="已办结工单" badge={`${allDone.length} 单`}>
              {allDone.length === 0 ? (
                <p className="tk-v-open-empty">暂无已办结记录</p>
              ) : (
                <div className="tk-v-open-list">
                  {allDone.map((t) => (
                    <button key={t.id} type="button" className="tk-v-open-row" onClick={() => setSelected(t)}>
                      <CheckCircle2 size={15} className="tk-v-done-chk" aria-hidden="true" />
                      <b>{t.title}</b>
                      <small>{t.category}</small>
                    </button>
                  ))}
                </div>
              )}
            </AppleDisclosure>
          </div>
        )}
      </div>

      {/* ② 底部悬浮双 Tab 胶囊栏（1:1 复刻 Projects | Sprint Review） */}
      <nav className="tk-v-dock" aria-label="报事报修视图切换">
        <button
          type="button"
          className={`tk-v-dock-btn${view === 'projects' && !selected ? ' is-on' : ''}`}
          onClick={() => {
            setSelected(null);
            setView('projects');
          }}
        >
          <ClipboardList size={17} strokeWidth={2.1} />
          <span>我的报修</span>
        </button>
        <button
          type="button"
          className={`tk-v-dock-btn${view === 'review' && !selected ? ' is-on' : ''}`}
          onClick={() => {
            setSelected(null);
            setView('review');
          }}
        >
          <BarChart3 size={17} strokeWidth={2.1} />
          <span>工单总览</span>
        </button>
      </nav>

      {/* 新建报修 Sheet */}
      <NewTicketSheet
        open={creating}
        initialCategory={draftCat}
        onClose={() => setCreating(false)}
        onCreated={(t) => {
          setCreating(false);
          setSelected(null);
          setView('projects');
          setData((prev) =>
            prev
              ? { ...prev, items: [t, ...prev.items.filter((x) => x.id !== t.id)] }
              : { status_labels: { pending: '待派单' }, items: [t] },
          );
          toast('报修已提交，物业正在安排师傅');
          load();
          reload();
        }}
      />

      {/* 报修说明 Sheet */}
      <BillsSheet open={helpOpen} title="报修说明" onClose={() => setHelpOpen(false)}>
        <ul className="tk-help-list">
          <li>
            <b>处理进度实时同步</b>
            提交后物业派单、师傅接单上门与完工状态会自动更新，点击任意工单可查看完整处理里程碑。
          </li>
          <li>
            <b>紧急程度说明</b>
            一般问题按正常排班处理；紧急/特急（如管道漏水、停电）将优先通知值班师傅联系。
          </li>
          <li>
            <b>公共区域问题</b>
            楼道、电梯等公区设施故障同样可在此提交，或前往「投诉建议」反馈。
          </li>
        </ul>
      </BillsSheet>
    </div>
  );
}

function TicketDetail({
  ticket,
  statusText,
  onClose,
}: {
  ticket: DemoTicket;
  statusText: string;
  onClose: () => void;
}) {
  const nav = useNavigate();
  const toast = useToast();
  const isOpen = OPEN.includes(ticket.status);

  return (
    <div>
      <div className="tk-detail-hero">
        <CatAvatar category={ticket.category} size={56} muted={!isOpen} />
        <h4>{ticket.title}</h4>
        <div className="tk-detail-badges">
          <span className={`tk-status-pill${isOpen ? ' is-open' : ticket.status === 'done' ? ' is-ok' : ''}`}>
            {statusText}
          </span>
          {ticket.urgency !== 'normal' && (
            <span className={`tk-urg${ticket.urgency === 'critical' ? ' is-crit' : ''}`}>
              {ticket.urgency === 'critical' ? '特急' : '紧急'}
            </span>
          )}
        </div>
        <span className="tk-detail-no">{ticket.no}</span>
      </div>

      <div className="tk-steps-box">
        <StepTrack status={ticket.status} />
      </div>

      <dl className="tk-kv">
        <div>
          <dt>报修分类</dt>
          <dd>{ticket.category || '其他报修'}</dd>
        </div>
        <div>
          <dt>负责师傅</dt>
          <dd>{ticket.worker || '待物业分配'}</dd>
        </div>
        <div>
          <dt>提交时间</dt>
          <dd>{shortTime(ticket.created_at)}</dd>
        </div>
        <div>
          <dt>{isOpen ? '预计处理' : '完工时间'}</dt>
          <dd>{isOpen ? `${shortTime(ticket.due_at)}前` : shortTime(ticket.finished_at) || '—'}</dd>
        </div>
      </dl>

      {ticket.events.length > 0 && (
        <>
          <h5 className="tk-events-title">处理记录</h5>
          <ul className="tk-events">
            {ticket.events.map((ev) => (
              <li key={`${ev.at}-${ev.action}`} className="tk-ev">
                <i className="tk-ev-dot" aria-hidden="true" />
                <div className="tk-ev-body">
                  <div className="tk-ev-head">
                    <b>
                      {ev.action}
                      {ev.actor ? ` · ${ev.actor}` : ''}
                    </b>
                    <small>{shortTime(ev.at)}</small>
                  </div>
                  {ev.note && <p>{ev.note}</p>}
                  {ev.photos.length > 0 && (
                    <div className="tk-ev-photos">
                      {ev.photos.map((p) => (
                        <img key={p.id} src={p.thumb || p.url} alt="" loading="lazy" />
                      ))}
                    </div>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="tk-sheet-actions">
        <button
          type="button"
          className="tk-btn-ghost"
          onClick={() => toast(ticket.worker ? `演示版：拨打${ticket.worker}的电话` : '还没派师傅')}
        >
          <Phone size={16} strokeWidth={2.2} />
          联系师傅
        </button>
        <button
          type="button"
          className="tk-btn-ghost"
          onClick={() => {
            onClose();
            sendToComplaint(nav, {
              body: `关于报修工单 ${ticket.no}「${ticket.title}」（当前状态：${statusText}）：`,
              source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
            });
          }}
        >
          升级投诉
        </button>
        <button
          type="button"
          className="tk-btn-ghost"
          onClick={() => {
            onClose();
            sendToLedger(nav, {
              amount: '',
              category: 'housing',
              merchant: ticket.worker ? `维修 · ${ticket.worker}` : '报事维修',
              note: `工单 ${ticket.no}「${ticket.title}」`,
              source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
            });
          }}
        >
          <ReceiptText size={16} strokeWidth={2.2} />
          记一笔维修费
        </button>
        <button
          type="button"
          className="tk-btn-primary"
          onClick={() => {
            onClose();
            askButler(nav, {
              prompt: `我的报修工单 ${ticket.no}「${ticket.title}」目前状态是「${statusText}」，帮我看看怎么跟进。`,
              source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
            });
          }}
        >
          <MessageCircle size={16} strokeWidth={2.2} />问 AI 管家
        </button>
      </div>
    </div>
  );
}

function NewTicketSheet({
  open,
  initialCategory,
  onClose,
  onCreated,
}: {
  open: boolean;
  initialCategory: string;
  onClose: () => void;
  onCreated: (t: DemoTicket) => void;
}) {
  const toast = useToast();
  const [category, setCategory] = useState<string>(initialCategory);
  const [urgency, setUrgency] = useState<'normal' | 'urgent' | 'critical'>('normal');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [photos, setPhotos] = useState<UploadedPhoto[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setCategory(initialCategory || CATEGORIES[0]);
      setUrgency('normal');
      setTitle('');
      setDescription('');
      setPhotos([]);
    }
  }, [open, initialCategory]);

  const onPick = async (file: File | undefined) => {
    if (!file || photos.length >= 4) return;
    setUploading(true);
    try {
      const shrunk = await shrinkPhoto(file);
      const uploaded = await uploadPhoto(shrunk.blob, () => {}, 'tickets');
      URL.revokeObjectURL(shrunk.url);
      setPhotos((prev) => [...prev, uploaded]);
    } catch (e) {
      toast(e instanceof Error ? e.message : '照片上传失败');
    } finally {
      setUploading(false);
    }
  };

  const submit = async () => {
    const t = title.trim();
    if (!t || busy || uploading) return;
    setBusy(true);
    try {
      const created = await demoApi.newTicket({
        category,
        urgency,
        title: t,
        description: description.trim() || t,
        photos: photos.map((p) => p.id),
      });
      onCreated(created);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '提交失败，请重试');
      setBusy(false);
    }
  };

  return (
    <BillsSheet
      open={open}
      title="发起报修"
      subtitle="填写问题后物业将尽快派单"
      busy={busy || uploading}
      onClose={onClose}
    >
      <div className="tk-form">
        <div>
          <span className="tk-field-label">报修分类</span>
          <AppleChipGroup options={CATEGORIES} value={category} onChange={setCategory} ariaLabel="选择报修分类" />
        </div>

        <div>
          <span className="tk-field-label">紧急程度</span>
          <AppleChipGroup
            options={URGENCIES.map((u) => ({ value: u.value, label: u.label }))}
            value={urgency}
            onChange={setUrgency}
            ariaLabel="选择紧急程度"
          />
        </div>

        <div>
          <label className="tk-field-label" htmlFor="tk-title-in">
            问题简述
          </label>
          <input
            id="tk-title-in"
            type="text"
            className="tk-input"
            maxLength={40}
            placeholder="如：厨房水龙头滴水"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>

        <div>
          <label className="tk-field-label" htmlFor="tk-desc-in">
            详细说明（选填）
          </label>
          <textarea
            id="tk-desc-in"
            className="tk-textarea"
            rows={3}
            maxLength={240}
            placeholder="方便上门的时间、具体位置或故障现象…"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div>
          <span className="tk-field-label">现场照片（选填，最多 4 张）</span>
          <div className="tk-photo-row">
            {photos.map((p) => (
              <div key={p.id} className="tk-photo-box">
                <img src={p.thumb || p.url} alt="" />
                <button
                  type="button"
                  className="tk-photo-x"
                  aria-label="删除照片"
                  onClick={() => setPhotos((prev) => prev.filter((x) => x.id !== p.id))}
                >
                  <X size={12} strokeWidth={2.6} />
                </button>
              </div>
            ))}
            {photos.length < 4 && (
              <button
                type="button"
                className="tk-photo-add"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
              >
                <Camera size={18} strokeWidth={1.8} />
                <span>{uploading ? '上传中' : '添加照片'}</span>
              </button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              hidden
              onChange={(e) => {
                void onPick(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>

        <div className="tk-sheet-actions">
          <button type="button" className="tk-btn-ghost" disabled={busy || uploading} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="tk-btn-primary"
            disabled={!title.trim() || busy || uploading}
            onClick={submit}
          >
            {busy ? '提交中…' : '提交报修'}
          </button>
        </div>
      </div>
    </BillsSheet>
  );
}
