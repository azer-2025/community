import {
  Building2,
  Car,
  Check,
  ChevronRight,
  Globe,
  HelpCircle,
  Lightbulb,
  Lock,
  MessageSquareText,
  PenLine,
  Plus,
  RefreshCw,
  Scale,
  ShieldAlert,
  Sparkles,
  ThumbsUp,
  Trees,
  Volume2,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import {
  ErrorState,
  IosSwitch,
  PhotoPicker,
  Sk,
  Skeleton,
  SourceBadge,
  useLoad,
  usePhotoPicker,
  useToast,
} from '../../components';
import { askButler, consumeComplaintDraft, type SourceMeta, sendToLegal } from '../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet } from '../bills/BillsUi';
import '../bills/bills.css';
import {
  classify,
  getMeta,
  getReport,
  type Meta,
  myReports,
  publicReports,
  type Report,
  type ReportDetail,
  type Status,
  setMetoo,
  submitReport,
} from '../gov/api';
import { agoText } from '../gov/parts';
import './complaints.css';

type Tab = 'open' | 'done' | 'public';
const TAB_ORDER: Tab[] = ['open', 'done', 'public'];
const STEPS: { key: Status; label: string }[] = [
  { key: 'submitted', label: '已提交' },
  { key: 'accepted', label: '已受理' },
  { key: 'processing', label: '处理中' },
  { key: 'done', label: '已办结' },
];
const SK_KEYS = ['s1', 's2', 's3'] as const;

function stepOf(status: Status): number {
  return Math.max(
    0,
    STEPS.findIndex((s) => s.key === status),
  );
}

function catToneOf(name: string): { bg: string; fg: string } {
  if (/车|停|占道/.test(name)) return { bg: '#E0E7FF', fg: '#4338CA' };
  if (/卫生|保洁|垃圾|环境/.test(name)) return { bg: '#DCFCE7', fg: '#15803D' };
  if (/绿|树|花|草/.test(name)) return { bg: '#CCFBF1', fg: '#0F766E' };
  if (/噪|吵|扰民|声/.test(name)) return { bg: '#F3E8FF', fg: '#7E22CE' };
  if (/安全|隐患|消防|门禁/.test(name)) return { bg: '#FFE4E6', fg: '#BE123C' };
  if (/灯|路灯|照明/.test(name)) return { bg: '#FEF3C7', fg: '#B45309' };
  if (/设施|电梯|楼道|物业/.test(name)) return { bg: '#DBEAFE', fg: '#1D4ED8' };
  return { bg: '#FFEDD5', fg: '#C2410C' };
}

function CatIcon({ name, size = 19 }: { name: string; size?: number }) {
  const p = { size, strokeWidth: 2 };
  if (/车|停|占道/.test(name)) return <Car {...p} />;
  if (/卫生|保洁|垃圾|环境/.test(name)) return <Sparkles {...p} />;
  if (/绿|树|花|草/.test(name)) return <Trees {...p} />;
  if (/噪|吵|扰民|声/.test(name)) return <Volume2 {...p} />;
  if (/安全|隐患|消防|门禁/.test(name)) return <ShieldAlert {...p} />;
  if (/灯|路灯|照明/.test(name)) return <Lightbulb {...p} />;
  if (/设施|电梯|楼道|物业/.test(name)) return <Building2 {...p} />;
  return <MessageSquareText {...p} />;
}

function CatAvatar({ name, size = 42, muted = false }: { name: string; size?: number; muted?: boolean }) {
  const tone = catToneOf(name);
  return (
    <span
      className="cp-cat-av"
      style={{
        width: size,
        height: size,
        background: muted ? '#F4F4F5' : tone.bg,
        color: muted ? '#71717A' : tone.fg,
      }}
      aria-hidden="true"
    >
      <CatIcon name={name} size={Math.round(size * 0.45)} />
    </span>
  );
}

function ListSkeleton() {
  return (
    <Skeleton className="cp-feed">
      {SK_KEYS.map((k) => (
        <div key={k} className="cp-post">
          <div className="cp-post-head">
            <Sk w={32} h={32} r="50%" />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <Sk w="30%" h={13} r={5} />
              <Sk w="44%" h={11} r={4} />
            </div>
          </div>
          <Sk w="94%" h={15} r={5} />
          <Sk w="72%" h={15} r={5} />
        </div>
      ))}
    </Skeleton>
  );
}

function ComplaintsHome() {
  const toast = useToast();
  const navigate = useNavigate();
  const [meta, reloadMeta, metaErr] = useLoad(getMeta, []);
  const [mine, reloadMine, mineErr] = useLoad(myReports, []);
  const [pub, reloadPub, pubErr] = useLoad(() => publicReports(), []);

  const [tab, setTab] = useState<Tab>('open');
  const [tabDir, setTabDir] = useState<'' | 'is-fwd' | 'is-back'>('');
  const [detailId, setDetailId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [draftCat, setDraftCat] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftSource, setDraftSource] = useState<SourceMeta | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [localPub, setLocalPub] = useState<Report[] | null>(null);
  const [localMine, setLocalMine] = useState<Report[] | null>(null);

  useEffect(() => {
    if (mine) setLocalMine(mine);
  }, [mine]);
  useEffect(() => {
    if (pub) setLocalPub(pub);
  }, [pub]);

  const mineList = localMine ?? [];
  const pubList = localPub ?? [];
  const openItems = useMemo(() => mineList.filter((r) => r.status !== 'done'), [mineList]);
  const doneItems = useMemo(() => mineList.filter((r) => r.status === 'done'), [mineList]);
  const items = tab === 'open' ? openItems : tab === 'done' ? doneItems : pubList;
  const quickCats = useMemo(() => Object.entries(meta?.categories ?? {}).slice(0, 4), [meta]);

  const openCreate = (cat = '') => {
    setDraftCat(cat);
    setDraftBody('');
    setDraftSource(null);
    setCreating(true);
  };
  useEffect(() => {
    const incoming = consumeComplaintDraft();
    if (!incoming) return;
    setDraftBody(incoming.body ?? '');
    setDraftSource(incoming.source);
    setCreating(true);
  }, []);

  const refreshAll = useCallback(() => {
    reloadMeta();
    reloadMine();
    reloadPub();
  }, [reloadMeta, reloadMine, reloadPub]);

  const switchTab = (next: Tab) => {
    if (next === tab) return;
    setTabDir(TAB_ORDER.indexOf(next) > TAB_ORDER.indexOf(tab) ? 'is-fwd' : 'is-back');
    setTab(next);
  };

  const toggleMetoo = async (r: Report) => {
    const next = !r.metoo;
    const patch = (list: Report[] | null) =>
      list?.map((x) =>
        x.id === r.id ? { ...x, metoo: next, metoo_count: Math.max(0, x.metoo_count + (next ? 1 : -1)) } : x,
      ) ?? null;
    setLocalPub(patch);
    setLocalMine(patch);
    try {
      const res = await setMetoo(r.id, next);
      const sync = (list: Report[] | null) =>
        list?.map((x) => (x.id === r.id ? { ...x, metoo: res.metoo, metoo_count: res.metoo_count } : x)) ?? null;
      setLocalPub(sync);
      setLocalMine(sync);
    } catch (e) {
      refreshAll();
      toast(e instanceof Error ? e.message : '操作失败', 'err');
    }
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'ai',
      label: '问 AI 管家帮我写建议',
      icon: <Sparkles size={16} strokeWidth={2} />,
      onClick: () =>
        askButler(navigate, {
          prompt:
            '我想向小区物业反映一个问题，帮我把语气整理得客观礼貌、有理有据（包含时间、地点、现象和期望解决方式）。',
          source: { kind: 'link', label: '投诉建议', to: '/s/complaints/' },
        }),
    },
    {
      key: 'new',
      label: '发起投诉建议',
      icon: <Plus size={17} strokeWidth={2.2} />,
      onClick: () => openCreate(),
    },
    {
      key: 'refresh',
      label: '刷新进度',
      icon: <RefreshCw size={16} strokeWidth={2} />,
      onClick: () => {
        refreshAll();
        toast('已刷新列表');
      },
    },
    {
      key: 'help',
      label: '使用说明',
      icon: <HelpCircle size={16} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => setHelpOpen(true),
    },
  ];

  const error = tab === 'public' ? pubErr : mineErr || metaErr;
  const loading = tab === 'public' ? !pub && !pubErr : !mine && !mineErr;

  return (
    <div className="r-page bl-page cp-page">
      <BillsHeader title="投诉建议" right={<BillsGlassMenu items={menuItems} />} />

      <div className="cp-scroll">
        {/* ① 顶部「一句话快速发声」白卡 */}
        <section className="cp-composer cp-in" style={{ '--i': 0 } as CSSProperties} aria-label="快速发起投诉建议">
          <button type="button" className="cp-composer-trigger" onClick={() => openCreate()}>
            <span className="cp-composer-ic" aria-hidden="true">
              <PenLine size={17} strokeWidth={2.2} />
            </span>
            <span className="cp-composer-ph">对小区环境、停车或服务有想法？说一句…</span>
            <span className="cp-composer-go">发声</span>
          </button>
          {quickCats.length > 0 && (
            <div className="cp-composer-tags">
              {quickCats.map(([code, label]) => (
                <button key={code} type="button" className="cp-topic-pill" onClick={() => openCreate(code)}>
                  #{label}
                </button>
              ))}
            </div>
          )}
        </section>

        {/* ② 左对齐轻量状态胶囊筛选 */}
        <div
          className="cp-filter-row cp-in"
          style={{ '--i': 1 } as CSSProperties}
          role="tablist"
          aria-label="投诉建议筛选"
        >
          {(
            [
              { value: 'open', label: '处理中', count: openItems.length },
              { value: 'done', label: '已办结', count: doneItems.length },
              { value: 'public', label: '邻里广场', count: pubList.length },
            ] as const
          ).map((f) => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={tab === f.value}
              className={`cp-filter-pill${tab === f.value ? ' is-on' : ''}`}
              onClick={() => switchTab(f.value)}
            >
              <span>{f.label}</span>
              {f.count > 0 && <small>{f.count}</small>}
            </button>
          ))}
        </div>

        {/* ③ 独立动态卡片流 */}
        <div key={tab} className={`cp-list-wrap ${tabDir}`}>
          {error ? (
            <ErrorState message={error} onRetry={refreshAll} />
          ) : loading ? (
            <ListSkeleton />
          ) : items.length === 0 ? (
            <div className="cp-empty">
              <span className="cp-empty-ic" aria-hidden="true">
                <MessageSquareText size={24} strokeWidth={1.8} />
              </span>
              <b>{tab === 'open' ? '没有处理中的建议' : tab === 'done' ? '还没有已办结的记录' : '邻里广场暂时空着'}</b>
              <p>
                {tab === 'public'
                  ? '提交建议时开启「公开到邻里广场」，邻居就能一起附议'
                  : '对小区环境、停车、服务有想法，点上方即可快速发声'}
              </p>
              {tab !== 'done' && (
                <button type="button" className="cp-empty-btn" onClick={() => openCreate()}>
                  <Plus size={16} strokeWidth={2.4} />
                  发起建议
                </button>
              )}
            </div>
          ) : (
            <div className="cp-feed">
              {items.map((r, i) => {
                const isOpen = r.status !== 'done';
                return (
                  <article key={r.id} className="cp-post cp-in" style={{ '--i': i } as CSSProperties}>
                    <div className="cp-post-head">
                      <CatAvatar name={r.category_name} size={32} muted={!isOpen} />
                      <div className="cp-post-author">
                        <b>{tab === 'public' ? r.who || '小区邻居' : '我提交的'}</b>
                        <small>
                          {r.where ? `${r.where} · ` : ''}
                          {agoText(r.created_at)}
                        </small>
                      </div>
                      <span className="cp-post-cat">{r.category_name}</span>
                    </div>

                    <button type="button" className="cp-post-body" onClick={() => setDetailId(r.id)}>
                      <p className="cp-post-text">{r.text}</p>
                      {r.photos.length > 0 && (
                        <div className="cp-post-thumbs">
                          {r.photos.slice(0, 4).map((p) => (
                            <img key={p.id} src={p.thumb || p.url} alt="" loading="lazy" />
                          ))}
                        </div>
                      )}
                    </button>

                    <div className="cp-post-foot">
                      <div className="cp-post-foot-l">
                        <span className={`cp-status-pill${isOpen ? ' is-open' : ' is-ok'}`}>{r.status_name}</span>
                        <span className="cp-vis">
                          {r.public ? (
                            <>
                              <Globe size={11} strokeWidth={2.2} aria-hidden="true" />
                              已公开
                            </>
                          ) : (
                            <>
                              <Lock size={11} strokeWidth={2.2} aria-hidden="true" />
                              仅物业可见
                            </>
                          )}
                        </span>
                      </div>
                      <div className="cp-post-foot-r">
                        {r.public && (
                          <button
                            type="button"
                            className={`cp-metoo-btn${r.metoo ? ' is-on' : ''}`}
                            aria-pressed={r.metoo}
                            aria-label="我也遇到"
                            onClick={() => void toggleMetoo(r)}
                          >
                            <ThumbsUp size={13} strokeWidth={2.3} />
                            <span>{r.metoo_count || '我也遇到'}</span>
                          </button>
                        )}
                        <button type="button" className="cp-detail-link" onClick={() => setDetailId(r.id)}>
                          进度
                          <ChevronRight size={14} strokeWidth={2.3} aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 详情 Sheet */}
      <BillsSheet open={detailId !== null} title="建议详情" onClose={() => setDetailId(null)}>
        {detailId !== null && (
          <DetailBody id={detailId} onMetooChanged={refreshAll} onClose={() => setDetailId(null)} />
        )}
      </BillsSheet>

      {/* 新建 Sheet */}
      <NewComplaintSheet
        open={creating}
        meta={meta ?? null}
        initialCategory={draftCat}
        initialText={draftBody}
        source={draftSource}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false);
          setTab('open');
          setLocalMine((prev) => [created, ...(prev ?? []).filter((x) => x.id !== created.id)]);
          if (created.public) setLocalPub((prev) => [created, ...(prev ?? []).filter((x) => x.id !== created.id)]);
          toast('已提交，物业会尽快受理');
          refreshAll();
        }}
      />

      {/* 说明 Sheet */}
      <BillsSheet open={helpOpen} title="使用说明" onClose={() => setHelpOpen(false)}>
        <ul className="cp-help-list">
          <li>
            <b>隐私保护</b>
            提交的投诉建议默认仅物业工作人员可见，不会公开给其他居民；你也可以主动开启「公开到邻里广场」方便邻居附议。
          </li>
          <li>
            <b>4 步透明进度</b>
            每条记录均可实时查看「已提交 → 已受理 → 处理中 → 已办结」状态与物业回复日志。
          </li>
          <li>
            <b>家里设备维修</b>
            如果是自家水电、门窗等需要师傅上门修的问题，请优先前往「报事报修」提交。
          </li>
        </ul>
      </BillsSheet>
    </div>
  );
}

function DetailBody({ id, onMetooChanged, onClose }: { id: number; onMetooChanged: () => void; onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const [data, reload, error] = useLoad(() => getReport(id), [id]);
  const [detail, setDetail] = useState<ReportDetail | null>(null);
  useEffect(() => {
    if (data) setDetail(data);
  }, [data]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!detail) {
    return (
      <Skeleton style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '12px 0' }}>
        <Sk w={56} h={56} r="50%" />
        <Sk w="80%" h={20} r={6} />
        <Sk w="100%" h={64} r={16} />
      </Skeleton>
    );
  }

  const isOpen = detail.status !== 'done';
  const step = stepOf(detail.status);

  const toggle = async () => {
    try {
      const res = await setMetoo(detail.id, !detail.metoo);
      setDetail({ ...detail, metoo: res.metoo, metoo_count: res.metoo_count });
      onMetooChanged();
    } catch (e) {
      toast(e instanceof Error ? e.message : '操作失败', 'err');
    }
  };

  return (
    <div>
      <div className="cp-detail-hero">
        <CatAvatar name={detail.category_name} size={56} muted={!isOpen} />
        <p className="cp-detail-text">{detail.text}</p>
        <div className="cp-detail-badges">
          <span className={`cp-status-pill${isOpen ? ' is-open' : ' is-ok'}`}>{detail.status_name}</span>
          <span className="cp-status-pill">{detail.category_name}</span>
          {detail.public && <span className="cp-status-pill">已公开</span>}
        </div>
      </div>

      <section className="cp-steps-row" aria-label="处理阶段">
        {STEPS.map((s, k) => {
          const done = k < step || !isOpen;
          const cur = isOpen && k === step;
          return (
            <div key={s.key} className={`cp-step${done ? ' is-done' : ''}${cur ? ' is-cur' : ''}`}>
              <i className="cp-step-dot" aria-hidden="true">
                {done ? <Check size={12} strokeWidth={3} /> : k + 1}
              </i>
              <span>{s.label}</span>
            </div>
          );
        })}
      </section>

      <dl className="cp-kv">
        <div>
          <dt>位置</dt>
          <dd>{detail.where || '未填写'}</dd>
        </div>
        <div>
          <dt>提交人</dt>
          <dd>{detail.who || '本人'}</dd>
        </div>
        <div>
          <dt>提交时间</dt>
          <dd>{agoText(detail.created_at)}</dd>
        </div>
        <div>
          <dt>附议人数</dt>
          <dd>{detail.metoo_count} 人遇到</dd>
        </div>
      </dl>

      {detail.photos.length > 0 && (
        <div className="cp-photos">
          {detail.photos.map((p) => (
            <img key={p.id} src={p.thumb || p.url} alt="" loading="lazy" />
          ))}
        </div>
      )}

      {detail.events.length > 0 && (
        <>
          <h5 className="cp-events-title">处理日志</h5>
          <ul className="cp-events">
            {detail.events.map((ev) => (
              <li key={ev.id} className="cp-ev">
                <i className="cp-ev-dot" aria-hidden="true" />
                <div className="cp-ev-body">
                  <div className="cp-ev-head">
                    <b>
                      {ev.status_name}
                      {ev.by ? ` · ${ev.by}` : ''}
                    </b>
                    <small>{agoText(ev.at)}</small>
                  </div>
                  {ev.note && <p>{ev.note}</p>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="cp-sheet-actions">
        {detail.public ? (
          <button type="button" className="cp-btn-ghost" onClick={() => void toggle()}>
            <ThumbsUp size={15} strokeWidth={2.2} />
            {detail.metoo ? '已附议' : '我也遇到'}（{detail.metoo_count}）
          </button>
        ) : (
          <button type="button" className="cp-btn-ghost" onClick={onClose}>
            仅物业可见
          </button>
        )}
        <button
          type="button"
          className="cp-btn-ghost"
          onClick={() => {
            onClose();
            sendToLegal(navigate, {
              text: `我在物业提交了【${detail.category_name}】投诉（${detail.status_name}）：${detail.text}${detail.where ? `，地点：${detail.where}` : ''}。想咨询一下维权依据和后续怎么处理。`,
              scene: 'neighbor',
              source: { kind: 'link', label: '投诉建议', to: '/s/complaints/' },
            });
          }}
        >
          <Scale size={15} strokeWidth={2.2} />
          法律咨询
        </button>
        <button type="button" className="cp-btn-primary" onClick={onClose}>
          知道了
        </button>
      </div>
    </div>
  );
}

function NewComplaintSheet({
  open,
  meta,
  initialCategory,
  initialText = '',
  source,
  onClose,
  onCreated,
}: {
  open: boolean;
  meta: Meta | null;
  initialCategory: string;
  initialText?: string;
  source?: SourceMeta | null;
  onClose: () => void;
  onCreated: (r: ReportDetail) => void;
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [category, setCategory] = useState('');
  const [categoryBy, setCategoryBy] = useState<'ai' | 'resident'>('resident');
  const [place, setPlace] = useState('');
  const [isPublic, setIsPublic] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [busy, setBusy] = useState(false);
  const maxPhotos = meta?.limits.photos ?? 6;
  const picker = usePhotoPicker(maxPhotos);

  const catEntries = useMemo(() => Object.entries(meta?.categories ?? {}), [meta]);

  const prevOpen = useRef(false);
  useEffect(() => {
    if (open && !prevOpen.current) {
      setText(initialText);
      setCategory(initialCategory || catEntries[0]?.[0] || '');
      setCategoryBy('resident');
      setPlace('');
      setIsPublic(false);
      picker.clear();
    }
    prevOpen.current = open;
  }, [open, initialCategory, initialText, catEntries, picker]);

  const runClassify = async () => {
    const t = text.trim();
    if (!t || aiBusy) return;
    setAiBusy(true);
    try {
      const res = await classify(t);
      if (res.category) {
        setCategory(res.category);
        setCategoryBy('ai');
        toast(`已归类为「${res.category_name}」`);
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : '归类失败，请手动选择', 'err');
    } finally {
      setAiBusy(false);
    }
  };

  const minLen = meta?.limits.text_min ?? 2;
  const ready = text.trim().length >= minLen && !!category && !busy && !picker.busy;

  const submit = async () => {
    if (!ready) return;
    setBusy(true);
    try {
      const res = await submitReport({
        text: text.trim(),
        category,
        category_by: categoryBy,
        near: meta?.my_building ?? '',
        place: place.trim(),
        public: isPublic,
        photo_file_ids: picker.ids,
      });
      picker.clear();
      onCreated(res);
    } catch (e) {
      toast(e instanceof Error ? e.message : '提交失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <BillsSheet open={open} title="发起投诉建议" subtitle="默认仅物业可见" busy={busy || picker.busy} onClose={onClose}>
      <div className="cp-form">
        {source && (
          <div style={{ marginBottom: 4 }}>
            <SourceBadge {...source} />
          </div>
        )}
        <div>
          <div className="cp-field-head">
            <label className="cp-field-label" htmlFor="cp-text-in">
              具体内容
            </label>
            {meta?.ai && (
              <button
                type="button"
                className="cp-ai-btn"
                disabled={text.trim().length < minLen || aiBusy}
                onClick={() => void runClassify()}
              >
                <Sparkles size={13} strokeWidth={2.2} />
                {aiBusy ? '归类中…' : 'AI 智能归类'}
              </button>
            )}
          </div>
          <textarea
            id="cp-text-in"
            className="cp-textarea"
            rows={4}
            maxLength={meta?.limits.text ?? 500}
            placeholder="说说遇到的问题或改进建议，比如：南门路灯不亮、地下车库垃圾未清运…"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>

        {catEntries.length > 0 && (
          <div>
            <div className="cp-field-head">
              <span className="cp-field-label">问题分类</span>
              {categoryBy === 'ai' && <span style={{ fontSize: 11.5, color: '#ea580c' }}>AI 推荐</span>}
            </div>
            <section className="cp-chips" aria-label="选择问题分类">
              {catEntries.map(([code, label]) => (
                <button
                  key={code}
                  type="button"
                  className={`cp-chip${category === code ? ' is-on' : ''}`}
                  aria-pressed={category === code}
                  onClick={() => {
                    setCategory(code);
                    setCategoryBy('resident');
                  }}
                >
                  {label}
                </button>
              ))}
            </section>
          </div>
        )}

        <div>
          <div className="cp-field-head">
            <label className="cp-field-label" htmlFor="cp-place-in">
              位置（选填）
            </label>
          </div>
          {meta && meta.places.length > 0 && (
            <section className="cp-chips" aria-label="快捷位置" style={{ marginBottom: 8 }}>
              {meta.places.slice(0, 6).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`cp-chip${place === p ? ' is-on' : ''}`}
                  aria-pressed={place === p}
                  onClick={() => setPlace(place === p ? '' : p)}
                >
                  {p}
                </button>
              ))}
            </section>
          )}
          <input
            id="cp-place-in"
            type="text"
            className="cp-input"
            maxLength={meta?.limits.place ?? 40}
            placeholder={meta?.my_building ? `如：${meta.my_building} 单元门附近` : '如：南门、地下车库 B 区'}
            value={place}
            onChange={(e) => setPlace(e.target.value)}
          />
        </div>

        <div>
          <div className="cp-field-head">
            <span className="cp-field-label">现场照片（选填，最多 {maxPhotos} 张）</span>
          </div>
          <PhotoPicker picker={picker} hint={`拍清楚问题在哪，最多 ${maxPhotos} 张`} />
        </div>

        <div className="cp-switch-row">
          <div>
            <b>公开到邻里广场</b>
            <small>允许同小区邻居看到并点「我也遇到」附议</small>
          </div>
          <IosSwitch checked={isPublic} onChange={setIsPublic} aria-label="公开到邻里广场" />
        </div>

        <div className="cp-sheet-actions">
          <button type="button" className="cp-btn-ghost" disabled={busy || picker.busy} onClick={onClose}>
            取消
          </button>
          <button type="button" className="cp-btn-primary" disabled={!ready} onClick={() => void submit()}>
            {busy ? '提交中…' : '提交建议'}
          </button>
        </div>
      </div>
    </BillsSheet>
  );
}

export default function ComplaintsRoutes() {
  return (
    <Routes>
      <Route index element={<ComplaintsHome />} />
    </Routes>
  );
}
