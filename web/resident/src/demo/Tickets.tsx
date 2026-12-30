import {
  Building2,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Clock,
  Copy,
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
  Star,
  Thermometer,
  User,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError, peekApiCache } from '../api/client';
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
const OPEN = ['pending', 'assigned', 'processing', 'accepting'];
const CATEGORIES = ['水电', '管道漏水', '门窗门锁', '电梯', '燃气', '公共设施', '其他'] as const;
const URGENCIES: { value: 'normal' | 'urgent' | 'critical'; label: string }[] = [
  { value: 'normal', label: '一般' },
  { value: 'urgent', label: '紧急' },
  { value: 'critical', label: '特急' },
];
const SK_KEYS = ['s1', 's2', 's3'] as const;

type ViewTab = 'list' | 'review';

const STATUS_FILTER_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'open', label: '进行中' },
  { value: 'accepting', label: '待验收' },
  { value: 'done', label: '已完成' },
];

const WORKER_PASTELS = [
  { bg: '#EDE9FE', fg: '#6D28D9' },
  { bg: '#DBEAFE', fg: '#1D4ED8' },
  { bg: '#DCFCE7', fg: '#15803D' },
  { bg: '#FCE7F3', fg: '#BE185D' },
  { bg: '#E0E7FF', fg: '#4338CA' },
] as const;

function workerTone(name: string) {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return WORKER_PASTELS[h % WORKER_PASTELS.length];
}

function activeStepIndexOf(status: string): number {
  if (status === 'pending') return 1;
  if (status === 'assigned' || status === 'processing') return 2;
  if (status === 'accepting') return 3;
  return 4;
}

function railRatioOf(status: string): number {
  if (!OPEN.includes(status)) return 1;
  if (status === 'pending') return 0.25;
  if (status === 'assigned') return 0.5;
  if (status === 'processing') return 0.6;
  if (status === 'accepting') return 0.75;
  return 1;
}

function progressText(t: DemoTicket): string {
  if (t.status === 'pending') return `物业正在派单 · ${shortTime(t.due_at)}前`;
  if (t.status === 'assigned') return `${t.worker || '师傅'}已接单 · 准备上门`;
  if (t.status === 'processing') return `${t.worker || '师傅'}正在上门处理`;
  if (t.status === 'accepting') return `${t.worker || '师傅'}已完工 · 待您验收`;
  if (t.status === 'done') return `${shortTime(t.finished_at)}已完成${t.worker ? ` · ${t.worker}` : ''}`;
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

function formatClock(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function computeEta(t: DemoTicket, nowMs: number): { label: string; value: string; unit: string; overdue?: boolean } {
  const createdMs = new Date(t.created_at).getTime();
  const dueMs = new Date(t.due_at).getTime();
  const finishedMs = t.finished_at ? new Date(t.finished_at).getTime() : Number.NaN;

  if (!OPEN.includes(t.status)) {
    if (!Number.isNaN(createdMs) && !Number.isNaN(finishedMs) && finishedMs >= createdMs) {
      const mins = Math.max(1, Math.round((finishedMs - createdMs) / 60000));
      if (mins < 60) return { label: '本次维修耗时', value: String(mins), unit: '分钟' };
      const hrs = (mins / 60).toFixed(1).replace(/\.0$/, '');
      return { label: '本次维修耗时', value: hrs, unit: '小时' };
    }
    return { label: '工单状态', value: t.status === 'done' ? '已完工' : '已关闭', unit: '' };
  }

  if (t.status === 'accepting') {
    return { label: '维修已完工', value: '待验收', unit: '' };
  }

  if (Number.isNaN(dueMs)) {
    return { label: '预计响应', value: '30', unit: '分钟' };
  }

  const diffMins = Math.round((dueMs - nowMs) / 60000);
  if (diffMins <= 0) {
    const overMins = Math.max(1, Math.abs(diffMins));
    if (overMins < 60) return { label: '已超预计时限', value: String(overMins), unit: '分钟', overdue: true };
    const overHrs = Math.round(overMins / 60);
    if (overHrs < 24) return { label: '已超预计时限', value: String(overHrs), unit: '小时', overdue: true };
    const overDays = Math.round(overHrs / 24);
    return { label: '已超预计时限', value: String(overDays), unit: '天', overdue: true };
  }
  if (diffMins < 90) {
    return { label: '预计完成时间', value: String(diffMins), unit: '分钟' };
  }
  const hrs = Math.round(diffMins / 60);
  if (hrs < 24) {
    return { label: '预计完成时间', value: String(hrs), unit: '小时' };
  }
  const days = (hrs / 24).toFixed(1).replace(/\.0$/, '');
  return { label: '预计完成时间', value: days, unit: '天' };
}

interface TimelineStep {
  stepNo: number;
  title: string;
  state: 'done' | 'active' | 'pending';
  rightText: string;
  isEstimated?: boolean;
}

function buildSteps(t: DemoTicket): TimelineStep[] {
  const isOpen = OPEN.includes(t.status);
  const idx = activeStepIndexOf(t.status);
  const evTime = (kw: RegExp) => {
    const found = t.events.find((e) => kw.test(e.action) || kw.test(e.note));
    return formatClock(found?.at);
  };

  const defs = [
    {
      title: '提交报修',
      doneTime: formatClock(t.created_at) || evTime(/提交|报修|建单/),
      estTime: '',
    },
    {
      title: '物业派单',
      doneTime: formatClock(t.assigned_at) || evTime(/派单|指派|接单/),
      estTime: '',
    },
    {
      title: '师傅上门',
      doneTime: evTime(/上门|处理|到场|开始/),
      estTime: '',
    },
    {
      title: '维修验收',
      doneTime: evTime(/完工|验收/),
      estTime: '',
    },
    {
      title: '已完成',
      doneTime: formatClock(t.finished_at) || evTime(/完成|确认验收/),
      estTime: formatClock(t.due_at) ? `~${formatClock(t.due_at)}` : '',
    },
  ];

  return defs.map((d, k) => {
    const isDone = !isOpen ? true : k < idx;
    const isActive = isOpen && k === idx;
    const state: 'done' | 'active' | 'pending' = isDone ? 'done' : isActive ? 'active' : 'pending';
    let rightText = '';
    let isEstimated = false;
    if (isDone) {
      rightText = d.doneTime || '已完成';
    } else if (isActive) {
      rightText = '进行中…';
    } else if (k === 4 && d.estTime) {
      rightText = d.estTime;
      isEstimated = true;
    }
    return { stepNo: k + 1, title: d.title, state, rightText, isEstimated };
  });
}

function urgencyBadge(u: string): { label: string; cls: string } {
  if (u === 'critical') return { label: '特急', cls: 'is-crit' };
  if (u === 'urgent') return { label: '紧急', cls: 'is-urg' };
  return { label: '一般', cls: 'is-norm' };
}

/** 报事报修（/demo/tickets）：苹果液态玻璃卡片 + 1:1 实时追踪详情页（紫罗兰液态光晕时间轴） */
export function Tickets({ back }: { back: () => void }) {
  const [data, setData] = useState<DemoTickets | null>(
    () => peekApiCache<DemoTickets>('/api/resident/tickets/board') ?? null,
  );
  const [error, setError] = useState('');
  const [view, setView] = useState<ViewTab>('list');
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [reviewMonth, setReviewMonth] = useState<'cur' | 'prev'>('cur');
  const [selected, setSelected] = useState<DemoTicket | null>(null);
  const [creating, setCreating] = useState(false);
  const [draftCat, setDraftCat] = useState<string>(CATEGORIES[0]);
  const [helpOpen, setHelpOpen] = useState(false);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const [acceptOpen, setAcceptOpen] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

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
    const clockTimer = window.setInterval(() => setNowMs(Date.now()), 30000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(clockTimer);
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
        const target = selected ?? data?.items[0];
        askButler(nav, {
          prompt: target
            ? `我有一条报修工单「${target.title}」（当前状态：${statusLabel(target.status)}），帮我看看接下来怎么跟进或先怎么应急处理。`
            : '家里遇到水电或门窗小故障，报修前我需要注意哪些安全事项？',
          source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
        });
      },
    },
    ...(selected || data?.items[0]
      ? [
          {
            key: 'plan',
            label: '工单加入家庭规划',
            icon: <Sparkles size={16} strokeWidth={2} />,
            onClick: () => {
              const target = selected ?? data?.items[0];
              if (!target) return;
              sendToFamilyPlan(nav, {
                title: `跟进报修 · ${target.title}`,
                content: `工单 ${target.no}，当前状态：${statusLabel(target.status)}${target.worker ? `，负责师傅：${target.worker}` : ''}。${target.events[0]?.note || '请留意物业师傅上门联系。'}`,
                source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
              });
            },
          },
          {
            key: 'ledger',
            label: '记一笔维修费',
            icon: <ReceiptText size={16} strokeWidth={2} />,
            onClick: () => {
              const target = selected ?? data?.items[0];
              if (!target) return;
              sendToLedger(nav, {
                amount: '',
                category: 'housing',
                merchant: target.worker ? `维修 · ${target.worker}` : '报事维修',
                note: `工单 ${target.no}「${target.title}」`,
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

  // 月度履约总览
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

  const handleCallWorker = (t: DemoTicket) => {
    if (t.worker_phone) {
      window.location.href = `tel:${t.worker_phone}`;
      return;
    }
    toast(t.worker ? `${t.worker}暂未登记直拨电话，可点右侧联系管家` : '物业正在调度值班师傅');
  };

  if (selected) {
    const eta = computeEta(selected, nowMs);
    const steps = buildSteps(selected);
    const tone = catToneOf(selected.category);
    const urg = urgencyBadge(selected.urgency);
    const isOpen = OPEN.includes(selected.status);
    const railRatio = railRatioOf(selected.status);
    const wTone = workerTone(selected.worker || '物业');
    const ratingText =
      selected.worker_rating !== null && selected.worker_rating !== undefined
        ? selected.worker_rating.toFixed(2)
        : '5.00';
    const doneCount = selected.worker_done_count ?? 0;
    const rawDesc = (selected.description || '').trim();
    const sameAsTitle =
      !rawDesc || rawDesc === selected.title.trim() || selected.title.trim().startsWith(rawDesc.slice(0, 12));
    const summarySub = sameAsTitle
      ? [selected.address, selected.category || '报事报修'].filter(Boolean).join(' · ')
      : [selected.address, rawDesc].filter(Boolean).join(' · ');
    const allPhotos = selected.events.flatMap((e) => e.photos);

    const copyNo = () => {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText(selected.no).then(
          () => toast(`已复制单号 ${selected.no}`),
          () => toast(`工单号：${selected.no}`),
        );
      } else {
        toast(`工单号：${selected.no}`);
      }
    };

    return (
      <div className="r-page tk-page tk-detail-page">
        <div className="tk-d-ambient" aria-hidden="true" />

        {/* 统一全站标准苹果三栏顶栏：左圆返回 + 居中标题 + 右圆液态玻璃菜单 */}
        <header className="tk-header tk-header-glass">
          <button type="button" className="tk-circle-btn" aria-label="返回工单列表" onClick={() => setSelected(null)}>
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>
          <h1 className="tk-header-title">工单详情</h1>
          <div className="tk-header-right">
            <BillsGlassMenu items={menuItems} />
          </div>
        </header>

        <div className="r-scroll tk-d-scroll">
          {error && <div className="tk-err">刷新失败：{error}</div>}

          {/* 1. 单号玻璃胶囊 + 大号预计完成时间 */}
          <section className="tk-eta-block tk-rise" style={{ '--i': 0 } as CSSProperties}>
            <div className="tk-eta-top-row">
              <button type="button" className="tk-no-pill" onClick={copyNo} aria-label="复制工单号">
                <span>#{selected.no}</span>
                <Copy size={12} strokeWidth={2.2} aria-hidden="true" />
              </button>
              {eta.overdue ? (
                <span className="tk-overdue-pill">{eta.label}</span>
              ) : (
                <span className="tk-eta-label">{eta.label}</span>
              )}
            </div>
            <div className="tk-eta-row">
              <strong className={`tk-eta-num${eta.overdue ? ' is-overdue' : ''}`}>{eta.value}</strong>
              {eta.unit && <span className="tk-eta-unit">{eta.unit}</span>}
            </div>
          </section>

          {/* 2. 报修摘要苹果玻璃卡片（去重副标题，可点开看完整描述与照片） */}
          <button
            type="button"
            className="tk-glass-card tk-summary-card tk-rise"
            style={{ '--i': 1 } as CSSProperties}
            onClick={() => setSummaryOpen(true)}
          >
            <span className="tk-sum-badge" style={{ background: tone.bg, color: tone.fg }} aria-hidden="true">
              <CatIcon category={selected.category} size={22} />
            </span>
            <div className="tk-sum-meta">
              <b>{selected.title}</b>
              <p>{summarySub}</p>
            </div>
            <span className={`tk-urg-chip ${urg.cls}`}>{isOpen ? urg.label : statusLabel(selected.status)}</span>
          </button>

          {/* 3. 紫罗兰液态光晕竖向进度轴（5 步） */}
          <section className="tk-timeline-sec tk-rise" style={{ '--i': 2 } as CSSProperties} aria-label="工单进度">
            <h2 className="tk-sec-kicker">处理进度</h2>
            <div className="tk-tl-wrap" style={{ '--rail': railRatio } as CSSProperties}>
              {/* 底层灰线 + 紫罗兰液态光晕生长条 */}
              <div className="tk-tl-rail-bg" aria-hidden="true" />
              <div className="tk-tl-rail-glow" aria-hidden="true" />
              <div className="tk-tl-rail-core" aria-hidden="true" />

              <ol className="tk-tl-list">
                {steps.map((st, idx) => (
                  <li
                    key={st.stepNo}
                    className={`tk-tl-item is-${st.state}`}
                    style={{ '--step-i': idx } as CSSProperties}
                  >
                    <span className="tk-tl-node" aria-hidden="true">
                      <i className="tk-tl-dot" />
                    </span>
                    <div className="tk-tl-text">
                      <small>第 {st.stepNo} 步</small>
                      <b>{st.title}</b>
                    </div>
                    <span
                      className={`tk-tl-time${st.state === 'active' ? ' is-live' : ''}${st.isEstimated ? ' is-est' : ''}`}
                    >
                      {st.rightText}
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          </section>

          {/* 4. 负责师傅苹果玻璃卡片（头像 + 姓名 + 真实评分/完工单数 + 查看记录胶囊） */}
          <section className="tk-glass-card tk-worker-card tk-rise" style={{ '--i': 3 } as CSSProperties}>
            <div className="tk-worker-left">
              <div className="tk-worker-top">
                <span className="tk-worker-av" style={{ background: wTone.bg, color: wTone.fg }} aria-hidden="true">
                  {selected.worker ? Array.from(selected.worker)[0] : <User size={16} strokeWidth={2.2} />}
                </span>
                <b className="tk-worker-name">{selected.worker || '物业调度中'}</b>
              </div>
              <div className="tk-worker-sub">
                {selected.worker ? (
                  <>
                    <Star size={14} className="tk-star-ic" fill="currentColor" aria-hidden="true" />
                    <span className="tk-worker-score">{ratingText}</span>
                    <span className="tk-worker-cnt">({doneCount} 单已完工)</span>
                  </>
                ) : (
                  <span className="tk-worker-cnt">正在为您指派最近的值班师傅</span>
                )}
              </div>
            </div>
            <button type="button" className="tk-track-pill" onClick={() => setRecordsOpen(true)}>
              查看记录
            </button>
          </section>

          {/* 5. 流式操作栏（随内容滚到底部出现，绝不与全局 AI 框重叠） */}
          <footer className="tk-d-footer">
            <button
              type="button"
              className="tk-call-btn"
              aria-label={selected.worker ? `致电${selected.worker}` : '联系物业'}
              onClick={() => handleCallWorker(selected)}
            >
              <Phone size={20} strokeWidth={2.2} />
            </button>

            {selected.status === 'accepting' ? (
              <button type="button" className="tk-primary-pill" onClick={() => setAcceptOpen(true)}>
                确认验收并评价
              </button>
            ) : isOpen ? (
              <button
                type="button"
                className="tk-primary-pill"
                onClick={() =>
                  askButler(nav, {
                    prompt: `帮我跟进报修工单 ${selected.no}「${selected.title}」（当前状态：${statusLabel(selected.status)}，负责师傅：${selected.worker || '待派单'}）。`,
                    source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
                  })
                }
              >
                联系管家跟进
              </button>
            ) : (
              <button type="button" className="tk-primary-pill" onClick={() => openCreate(selected.category)}>
                再次发起报修
              </button>
            )}
          </footer>
        </div>

        {/* 报修详情摘要抽屉（完整描述与现场照片） */}
        <BillsSheet
          open={summaryOpen}
          title="报修内容"
          subtitle={`${selected.category} · #${selected.no}`}
          onClose={() => setSummaryOpen(false)}
        >
          <div className="tk-rec-body">
            <div className="tk-sum-sheet-box">
              <b>{selected.title}</b>
              {selected.address && <small>位置：{selected.address}</small>}
              <p>{selected.description || '未填写补充说明'}</p>
            </div>
            {allPhotos.length > 0 && (
              <div className="tk-ev-photos">
                {allPhotos.map((p) => (
                  <img key={p.id} src={p.thumb || p.url} alt="" loading="lazy" />
                ))}
              </div>
            )}
          </div>
        </BillsSheet>

        {/* 处理记录与照片抽屉 */}
        <BillsSheet
          open={recordsOpen}
          title="处理记录"
          subtitle={`${selected.no} · ${selected.category}`}
          onClose={() => setRecordsOpen(false)}
        >
          <div className="tk-rec-body">
            {selected.events.length === 0 ? (
              <p className="tk-rec-empty">暂无详细处理日志，物业更新后会自动同步</p>
            ) : (
              <ul className="tk-events">
                {selected.events.map((ev) => (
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
            )}

            <div className="tk-rec-links">
              <button
                type="button"
                className="tk-btn-ghost"
                onClick={() => {
                  setRecordsOpen(false);
                  sendToLedger(nav, {
                    amount: '',
                    category: 'housing',
                    merchant: selected.worker ? `维修 · ${selected.worker}` : '报事维修',
                    note: `工单 ${selected.no}「${selected.title}」`,
                    source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
                  });
                }}
              >
                <ReceiptText size={15} strokeWidth={2.2} />
                记维修费
              </button>
              <button
                type="button"
                className="tk-btn-ghost"
                onClick={() => {
                  setRecordsOpen(false);
                  sendToComplaint(nav, {
                    body: `关于报修工单 ${selected.no}「${selected.title}」（当前状态：${statusLabel(selected.status)}）：`,
                    source: { kind: 'link', label: '报事报修', to: '/demo/tickets' },
                  });
                }}
              >
                升级投诉
              </button>
            </div>
          </div>
        </BillsSheet>

        {/* 验收并评价抽屉 */}
        <AcceptTicketSheet
          open={acceptOpen}
          ticket={selected}
          onClose={() => setAcceptOpen(false)}
          onAccepted={(updated) => {
            setAcceptOpen(false);
            setSelected(updated);
            setData((prev) =>
              prev ? { ...prev, items: prev.items.map((x) => (x.id === updated.id ? updated : x)) } : prev,
            );
            toast('验收成功，感谢您的评价');
            load();
          }}
        />

        <NewTicketSheet
          open={creating}
          initialCategory={draftCat}
          onClose={() => setCreating(false)}
          onCreated={(t) => {
            setCreating(false);
            setSelected(t);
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

        <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
      </div>
    );
  }

  return (
    <div className="r-page tk-page">
      {/* 顶栏对齐「生活记账」极简苹果三栏结构 */}
      <header className="tk-header">
        <button type="button" className="tk-circle-btn" aria-label="返回" onClick={back}>
          <ChevronLeft size={20} strokeWidth={2.2} />
        </button>
        <h1 className="tk-header-title">报事报修</h1>
        <div className="tk-header-right">
          <BillsGlassMenu items={menuItems} />
        </div>
      </header>

      <div className="r-scroll tk-scroll">
        {error && <div className="tk-err">刷新失败：{error}</div>}

        {/* 顶部苹果分段胶囊切换 */}
        <div className="tk-seg-wrap tk-rise" style={{ '--i': 0 } as CSSProperties}>
          <div className="tk-seg" role="tablist" aria-label="报事报修视图">
            <span className={`tk-seg-thumb${view === 'review' ? ' is-right' : ''}`} aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={view === 'list'}
              className={`tk-seg-btn${view === 'list' ? ' is-on' : ''}`}
              onClick={() => setView('list')}
            >
              我的报修
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'review'}
              className={`tk-seg-btn${view === 'review' ? ' is-on' : ''}`}
              onClick={() => setView('review')}
            >
              履约总览
            </button>
          </div>
        </div>

        {view === 'list' ? (
          <div key="v-list" className="tk-body">
            {/* 顶部玻璃概览卡（对齐「生活记账」sb-total-card） */}
            <section className="tk-glass-card tk-hero-card tk-rise" style={{ '--i': 1 } as CSSProperties}>
              <div className="tk-hero-top">
                <div>
                  <span className="tk-muted">物业服务 · 实时追踪</span>
                  <div className="tk-hero-stat">
                    <strong>{allOpen.length}</strong>
                    <span>单进行中</span>
                    <em className="tk-hero-sub">共 {allItems.length} 单</em>
                  </div>
                </div>
                <button type="button" className="tk-hero-cta" onClick={() => openCreate()}>
                  <Plus size={16} strokeWidth={2.4} />
                  <span>发起报修</span>
                </button>
              </div>

              <section className="tk-quick-strip" aria-label="快捷报修分类">
                {CATEGORIES.map((cat) => (
                  <button key={cat} type="button" className="tk-qchip" onClick={() => openCreate(cat)}>
                    <CatIcon category={cat} size={14} />
                    <span>{cat}</span>
                  </button>
                ))}
              </section>
            </section>

            {/* 搜索 + 液态玻璃状态筛选 */}
            <div className="tk-filter-row tk-rise" style={{ '--i': 2 } as CSSProperties}>
              <div className="tk-search">
                <Search size={16} strokeWidth={2.1} aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索工单、地点或师傅…"
                  aria-label="搜索报修工单"
                />
                {query && (
                  <button type="button" className="tk-clear" aria-label="清空" onClick={() => setQuery('')}>
                    <X size={13} strokeWidth={2.4} />
                  </button>
                )}
              </div>
              <div className="tk-status-sel">
                <AppleSelect
                  value={statusFilter}
                  onChange={setStatusFilter}
                  ariaLabel="按状态筛选"
                  options={STATUS_FILTER_OPTIONS}
                />
              </div>
            </div>

            {!data && !error ? (
              <Skeleton style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {SK_KEYS.map((k) => (
                  <Sk key={k} w="100%" h={92} r={22} />
                ))}
              </Skeleton>
            ) : (
              <>
                {openItems.length > 0 && (
                  <section className="tk-group">
                    <div className="tk-group-head">
                      <h3>进行中</h3>
                      <span>{openItems.length}</span>
                    </div>
                    <div className="tk-card-list">
                      {openItems.map((t, idx) => {
                        const tone = catToneOf(t.category);
                        const eta = computeEta(t, nowMs);
                        const pct = Math.round(railRatioOf(t.status) * 100);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className="tk-glass-card tk-row-card tk-rise"
                            style={{ '--i': Math.min(idx + 3, 8) } as CSSProperties}
                            onClick={() => setSelected(t)}
                          >
                            <div className="tk-row-main">
                              <span
                                className="tk-squircle"
                                style={{ background: tone.bg, color: tone.fg }}
                                aria-hidden="true"
                              >
                                <CatIcon category={t.category} size={20} />
                              </span>
                              <div className="tk-row-tx">
                                <div className="tk-row-title-line">
                                  <b>{t.title}</b>
                                  <span className="tk-row-status">{statusLabel(t.status)}</span>
                                </div>
                                <small>{t.worker ? `${t.worker} · ${t.category}` : `${t.category} · 待派单`}</small>
                                <div className="tk-row-foot">
                                  <span className="tk-row-eta">
                                    <Clock size={12} strokeWidth={2.2} aria-hidden="true" />
                                    {eta.unit ? `约 ${eta.value} ${eta.unit}` : eta.value}
                                  </span>
                                  <div className="tk-mini-bar" aria-hidden="true">
                                    <i style={{ width: `${pct}%` }} />
                                  </div>
                                </div>
                              </div>
                              <ChevronRight size={16} className="tk-chev" aria-hidden="true" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {doneItems.length > 0 && (
                  <section className="tk-group">
                    <div className="tk-group-head">
                      <h3>已完成</h3>
                      <span>{doneItems.length}</span>
                    </div>
                    <div className="tk-card-list">
                      {doneItems.map((t, idx) => {
                        const wTone = workerTone(t.worker || '物业');
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className="tk-glass-card tk-row-card is-done tk-rise"
                            style={{ '--i': Math.min(idx + 3, 8) } as CSSProperties}
                            onClick={() => setSelected(t)}
                          >
                            <div className="tk-row-main">
                              <span
                                className="tk-squircle"
                                style={{ background: '#F2F2F7', color: '#6E6E73' }}
                                aria-hidden="true"
                              >
                                <CatIcon category={t.category} size={20} />
                              </span>
                              <div className="tk-row-tx">
                                <div className="tk-row-title-line">
                                  <b>{t.title}</b>
                                  <span className="tk-row-done-tag">已完成</span>
                                </div>
                                <small>{progressText(t)}</small>
                              </div>
                              <span
                                className="tk-av-mini"
                                style={{ background: wTone.bg, color: wTone.fg }}
                                aria-hidden="true"
                              >
                                {Array.from(t.worker || '物')[0]}
                              </span>
                              <ChevronRight size={16} className="tk-chev" aria-hidden="true" />
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {openItems.length === 0 && doneItems.length === 0 && (
                  <div className="tk-glass-card tk-empty tk-rise" style={{ '--i': 3 } as CSSProperties}>
                    <ClipboardList size={28} strokeWidth={1.7} className="tk-empty-ic" aria-hidden="true" />
                    <b>还没有报修记录</b>
                    <small>点上方「发起报修」或快捷分类，物业师傅即时响应</small>
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div key="v-review" className="tk-body">
            {/* 月度履约玻璃概览卡 */}
            <section
              className={`tk-glass-card tk-rev-hero tk-rise${reviewMonth === 'prev' ? ' is-prev' : ''}`}
              style={{ '--i': 1 } as CSSProperties}
            >
              <div className="tk-rev-l">
                <small>{reviewMonth === 'cur' ? '2026年12月 · 本月周期' : '2026年11月 · 上月归档'}</small>
                <h2>
                  已办结 {revDone} / {revTotal} 单
                </h2>
                <span>{revOpen > 0 ? `${revOpen} 单处理中` : '全部工单已按期闭环'}</span>
              </div>
              <div className="tk-rev-ring">
                <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden="true">
                  <circle className="tk-ring-bg" cx="32" cy="32" r={ringR} />
                  <circle
                    className="tk-ring-fg"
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

            {/* 月度点阵卡 */}
            <section className="tk-glass-card tk-sec-card tk-rise" style={{ '--i': 2 } as CSSProperties}>
              <div className="tk-sec-top">
                <h3>月度履约</h3>
                <span>已办结 / 总数</span>
              </div>
              <button
                type="button"
                className={`tk-hist-row${reviewMonth === 'prev' ? ' is-on' : ''}`}
                onClick={() => setReviewMonth('prev')}
              >
                <span className="tk-hist-name">11月</span>
                <span className="tk-dots" aria-hidden="true">
                  {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                    <i key={i} className="is-done" />
                  ))}
                </span>
                <small>8 / 8</small>
              </button>
              <button
                type="button"
                className={`tk-hist-row${reviewMonth === 'cur' ? ' is-on' : ''}`}
                onClick={() => setReviewMonth('cur')}
              >
                <span className="tk-hist-name">12月</span>
                <span className="tk-dots" aria-hidden="true">
                  {Array.from({ length: curTotal }, (_, idx) => idx + 1).map((n) => (
                    <i key={`cur-${n}`} className={n <= curDone ? 'is-done' : ''} />
                  ))}
                </span>
                <small>
                  {curDone} / {curTotal}
                </small>
              </button>
              <div className="tk-legend">
                <span>
                  <i className="is-done" /> 已办结
                </span>
                <span>
                  <i /> 处理中
                </span>
              </div>
            </section>

            {/* 当前待办 */}
            <section className="tk-glass-card tk-sec-card tk-rise" style={{ '--i': 3 } as CSSProperties}>
              <div className="tk-sec-top">
                <h3>当前待办</h3>
                <span>{allOpen.length} 单</span>
              </div>
              {allOpen.length === 0 ? (
                <p className="tk-open-empty">当前没有积压工单</p>
              ) : (
                <div className="tk-open-list">
                  {allOpen.map((t) => (
                    <button key={t.id} type="button" className="tk-open-row" onClick={() => setSelected(t)}>
                      <span className="tk-open-dot" aria-hidden="true" />
                      <b>{t.title}</b>
                      <small>{t.category}</small>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* 已办结工单折叠卡 */}
            <div className="tk-rise" style={{ '--i': 4 } as CSSProperties}>
              <AppleDisclosure title="已办结工单" badge={`${allDone.length} 单`}>
                {allDone.length === 0 ? (
                  <p className="tk-open-empty">暂无已办结记录</p>
                ) : (
                  <div className="tk-open-list">
                    {allDone.map((t) => (
                      <button key={t.id} type="button" className="tk-open-row" onClick={() => setSelected(t)}>
                        <CheckCircle2 size={15} className="tk-done-chk" aria-hidden="true" />
                        <b>{t.title}</b>
                        <small>{t.category}</small>
                      </button>
                    ))}
                  </div>
                )}
              </AppleDisclosure>
            </div>
          </div>
        )}
      </div>

      {/* 新建报修苹果玻璃抽屉 */}
      <NewTicketSheet
        open={creating}
        initialCategory={draftCat}
        onClose={() => setCreating(false)}
        onCreated={(t) => {
          setCreating(false);
          setSelected(t);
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

      <HelpSheet open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}

function HelpSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <BillsSheet open={open} title="报修说明" onClose={onClose}>
      <ul className="tk-help-list">
        <li>
          <b>处理进度实时同步</b>
          提交后物业派单、师傅接单上门与完工验收会实时同步，点击任意工单可查看 5 步动态时间轴。
        </li>
        <li>
          <b>紧急程度说明</b>
          一般问题 24 小时内处理；紧急问题 2 小时内响应；特急问题（如漏水、停电）30 分钟内优先响应。
        </li>
        <li>
          <b>公共区域问题</b>
          楼道、电梯等公区设施故障同样可在此提交，或前往「投诉建议」反馈。
        </li>
      </ul>
    </BillsSheet>
  );
}

function AcceptTicketSheet({
  open,
  ticket,
  onClose,
  onAccepted,
}: {
  open: boolean;
  ticket: DemoTicket;
  onClose: () => void;
  onAccepted: (t: DemoTicket) => void;
}) {
  const toast = useToast();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setRating(5);
      setComment('');
      setBusy(false);
    }
  }, [open]);

  const submit = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const updated = await demoApi.acceptTicket(ticket.no, { rating, comment: comment.trim() });
      onAccepted(updated);
    } catch (e) {
      toast(e instanceof ApiError ? e.message : '验收失败，请重试');
      setBusy(false);
    }
  };

  return (
    <BillsSheet
      open={open}
      title="确认验收"
      subtitle={`请为${ticket.worker || '本次维修'}的服务打分`}
      busy={busy}
      onClose={onClose}
    >
      <div className="tk-form">
        <fieldset className="tk-stars-row" aria-label="服务评分">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={n <= rating}
              aria-label={`${n}星`}
              className={`tk-star-btn${n <= rating ? ' is-on' : ''}`}
              onClick={() => setRating(n)}
            >
              <Star size={28} fill={n <= rating ? 'currentColor' : 'none'} strokeWidth={1.8} />
            </button>
          ))}
        </fieldset>

        <div>
          <label className="tk-field-label" htmlFor="tk-accept-note">
            服务评价（选填）
          </label>
          <textarea
            id="tk-accept-note"
            className="tk-textarea"
            rows={3}
            maxLength={200}
            placeholder="师傅响应及时、维修细致…"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
          />
        </div>

        <div className="tk-sheet-actions">
          <button type="button" className="tk-btn-ghost" disabled={busy} onClick={onClose}>
            取消
          </button>
          <button type="button" className="tk-btn-primary" disabled={busy} onClick={submit}>
            <Check size={16} strokeWidth={2.5} />
            {busy ? '提交中…' : '确认验收'}
          </button>
        </div>
      </div>
    </BillsSheet>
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
