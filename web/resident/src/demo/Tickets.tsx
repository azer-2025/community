import {
  Building2,
  Camera,
  Check,
  ChevronRight,
  Droplets,
  HelpCircle,
  KeyRound,
  MessageCircle,
  Phone,
  Plus,
  ReceiptText,
  RefreshCw,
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
import { Sk, Skeleton, shrinkPhoto } from '../components';
import { askButler, sendToComplaint, sendToFamilyPlan, sendToLedger } from '../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet } from '../services/bills/BillsUi';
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

type Tab = 'open' | 'done';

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

/** 报事报修（/demo/tickets）：Apple 支持 / 实况追踪风（实况进度卡 + 3×2 快捷报修宫格 + 下划线 Tab + 独立工单卡） */
export function Tickets({ back }: { back: () => void }) {
  const [data, setData] = useState<DemoTickets | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('open');
  const [tabDir, setTabDir] = useState<'' | 'is-fwd' | 'is-back'>('');
  const [selected, setSelected] = useState<DemoTicket | null>(null);
  const [creating, setCreating] = useState(false);
  const [draftCat, setDraftCat] = useState<string>(CATEGORIES[0]);
  const [helpOpen, setHelpOpen] = useState(false);

  const nav = useNavigate();
  const toast = useToast();
  const { home, reload } = useHome();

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
  const openItems = useMemo(() => allItems.filter((t) => OPEN.includes(t.status)), [allItems]);
  const doneItems = useMemo(() => allItems.filter((t) => !OPEN.includes(t.status)), [allItems]);
  const liveTicket = openItems[0] ?? null;
  const restOpen = openItems.slice(1);
  const listItems = tab === 'open' ? restOpen : doneItems;

  const openCreate = (cat: string = CATEGORIES[0]) => {
    setDraftCat(cat);
    setCreating(true);
  };

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setTabDir(next === 'done' ? 'is-fwd' : 'is-back');
    setTab(next);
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

  return (
    <div className="dm-page bl-page tk-page">
      <BillsHeader title="报事报修" onBack={back} right={<BillsGlassMenu items={menuItems} />} />

      <div className="tk-scroll">
        {error && <div className="tk-err">刷新失败：{error}</div>}

        {/* ① 置顶实况追踪卡 */}
        {!data && !error ? (
          <Skeleton className="tk-live">
            <Sk w={110} h={14} r={5} />
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <Sk w={46} h={46} r="50%" />
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <Sk w="60%" h={18} r={6} />
                <Sk w="48%" h={13} r={5} />
              </div>
            </div>
            <Sk w="100%" h={36} r={12} />
          </Skeleton>
        ) : liveTicket ? (
          <section className="tk-live tk-in" style={{ '--i': 0 } as CSSProperties} aria-label="当前进行中工单">
            <div className="tk-live-top">
              <span className="tk-live-badge">
                <i className="tk-live-dot" aria-hidden="true" />
                {statusLabel(liveTicket.status)} · 实时追踪
              </span>
              <span className="tk-live-no">
                {liveTicket.urgency !== 'normal' && (
                  <span className={`tk-urg${liveTicket.urgency === 'critical' ? ' is-crit' : ''}`}>
                    {liveTicket.urgency === 'critical' ? '特急' : '紧急'}
                  </span>
                )}
                {liveTicket.no}
              </span>
            </div>
            <div className="tk-live-main">
              <CatAvatar category={liveTicket.category} size={46} />
              <div className="tk-live-tx">
                <b>{liveTicket.title}</b>
                <small>{progressText(liveTicket)}</small>
              </div>
            </div>
            <StepTrack status={liveTicket.status} />
            <div className="tk-live-btns">
              <button
                type="button"
                className="tk-btn-ghost"
                onClick={() => toast(liveTicket.worker ? `演示版：拨打${liveTicket.worker}的电话` : '还没派师傅')}
              >
                <Phone size={15} strokeWidth={2.2} />
                联系师傅
              </button>
              <button type="button" className="tk-btn-primary" onClick={() => setSelected(liveTicket)}>
                查看详情
                <ChevronRight size={15} strokeWidth={2.4} />
              </button>
            </div>
          </section>
        ) : (
          <section className="tk-calm tk-in" style={{ '--i': 0 } as CSSProperties}>
            <div className="tk-calm-tx">
              <b>家里一切正常</b>
              <small>需要维修时，点下方分类即可快速派单</small>
            </div>
            {home?.house && <span className="tk-calm-house">{home.house}</span>}
          </section>
        )}

        {/* ② 3×2 快捷报修瓷砖宫格 */}
        <section className="tk-sec tk-in" style={{ '--i': 1 } as CSSProperties} aria-label="快捷报修">
          <div className="tk-sec-head">
            <h3>快捷报修</h3>
            <span>点选分类直接发单</span>
          </div>
          <div className="tk-quick-grid">
            {CATEGORIES.map((cat) => (
              <button key={cat} type="button" className="tk-tile" onClick={() => openCreate(cat)}>
                <CatAvatar category={cat} size={40} />
                <span>{cat}</span>
              </button>
            ))}
          </div>
        </section>

        {/* ③ 下划线 Tab + 独立工单卡 */}
        <section className="tk-sec tk-in" style={{ '--i': 2 } as CSSProperties} aria-label="工单记录">
          <div className="tk-utabs" role="tablist" aria-label="工单状态">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'open'}
              className={`tk-utab${tab === 'open' ? ' is-on' : ''}`}
              onClick={() => switchTab('open')}
            >
              进行中 <small>{openItems.length}</small>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'done'}
              className={`tk-utab${tab === 'done' ? ' is-on' : ''}`}
              onClick={() => switchTab('done')}
            >
              已完成 <small>{doneItems.length}</small>
            </button>
          </div>

          <div key={tab} className={`tk-list-wrap ${tabDir}`}>
            {!data && !error ? (
              <Skeleton style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {SK_KEYS.map((k) => (
                  <Sk key={k} w="100%" h={70} r={20} />
                ))}
              </Skeleton>
            ) : listItems.length === 0 ? (
              <p className="tk-hint">
                {tab === 'open'
                  ? liveTicket
                    ? '当前只有上方这一单在进行中'
                    : '暂无进行中的工单'
                  : '还没有已完成的工单记录'}
              </p>
            ) : (
              listItems.map((t, i) => {
                const isOpen = OPEN.includes(t.status);
                return (
                  <button
                    key={t.id}
                    type="button"
                    className="tk-mini-card tk-in"
                    style={{ '--i': i } as CSSProperties}
                    onClick={() => setSelected(t)}
                  >
                    <CatAvatar category={t.category} size={40} muted={!isOpen} />
                    <div className="tk-mini-meta">
                      <span className="tk-mini-title">
                        <b>{t.title}</b>
                        {t.urgency !== 'normal' && (
                          <span className={`tk-urg${t.urgency === 'critical' ? ' is-crit' : ''}`}>
                            {t.urgency === 'critical' ? '特急' : '紧急'}
                          </span>
                        )}
                      </span>
                      <small>{progressText(t)}</small>
                    </div>
                    <span className={`tk-status-pill${isOpen ? ' is-open' : t.status === 'done' ? ' is-ok' : ''}`}>
                      {statusLabel(t.status)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* 工单详情 Sheet */}
      <BillsSheet
        open={!!selected}
        title="工单详情"
        subtitle={selected ? selected.no : undefined}
        onClose={() => setSelected(null)}
      >
        {selected && (
          <TicketDetail ticket={selected} statusText={statusLabel(selected.status)} onClose={() => setSelected(null)} />
        )}
      </BillsSheet>

      {/* 新建报修 Sheet */}
      <NewTicketSheet
        open={creating}
        initialCategory={draftCat}
        onClose={() => setCreating(false)}
        onCreated={(t) => {
          setCreating(false);
          setTab('open');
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
            提交后物业派单、师傅接单上门与完工状态会自动更新，点击任意工单可查看完整处理日志。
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
          <section className="tk-chips" aria-label="选择报修分类">
            {CATEGORIES.map((c) => (
              <button
                key={c}
                type="button"
                className={`tk-chip${category === c ? ' is-on' : ''}`}
                aria-pressed={category === c}
                onClick={() => setCategory(c)}
              >
                {c}
              </button>
            ))}
          </section>
        </div>

        <div>
          <span className="tk-field-label">紧急程度</span>
          <section className="tk-chips" aria-label="选择紧急程度">
            {URGENCIES.map((u) => (
              <button
                key={u.value}
                type="button"
                className={`tk-chip${urgency === u.value ? ' is-on' : ''}`}
                aria-pressed={urgency === u.value}
                onClick={() => setUrgency(u.value)}
              >
                {u.label}
              </button>
            ))}
          </section>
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
