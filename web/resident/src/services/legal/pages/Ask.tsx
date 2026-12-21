import {
  ArrowRight,
  ArrowUp,
  BookOpen,
  CalendarDays,
  Check,
  FolderOpen,
  ListChecks,
  LockKeyhole,
  PenLine,
  Phone,
  Plus,
  Scale,
  Trash2,
  UserRound,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, SkText, SourceBadge, useLoad, useToast } from '../../../components';
import { AppleChipGroup } from '../../../components/AppleChipGroup';
import { consumeLegalDraft, type LegalDraft, type SourceMeta } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet } from '../../bills/BillsUi';
import {
  ask,
  BASE,
  dayText,
  deleteCase,
  getBookings,
  getCase,
  getCases,
  getMeta,
  isBookingActive,
  type Turn,
} from '../api';

const REPAIR_RE = /漏水|停水|停电|电梯|门锁|管道|维修|下水道|暖气/;

const EXAMPLES: Record<string, string[]> = {
  rent: ['房东不退押金怎么办？', '没到期房东要收房，能要赔偿吗？'],
  labor: ['公司拖欠工资两个月了', '被辞退了没有补偿'],
  contract: ['对方收了定金不发货', '合同里的违约金太高了能改吗？'],
  debt: ['朋友借钱不还，只有微信转账记录', '借条上没写利息能要利息吗？'],
  neighbor: ['楼上漏水把我家泡了', '邻居在楼道堆东西'],
  family: ['离婚时房子怎么分？', '父母的房子子女怎么继承？'],
  consumer: ['买到假货商家不认', '健身卡老板跑路了'],
};

/** 私人卷宗工作台：入口即对话框，但以「私密立案 + 法律意见书 + 卷宗/文书/约律师工具条」与通用管家彻底区隔。 */
export default function Ask() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const caseParam = Number(params.get('case')) || null;
  const sceneParam = params.get('scene') ?? '';
  // 首问已经带回完整会话。写回地址便于刷新续问，不再发一次可能覆盖新消息的旧详情请求。
  const createdHere = useRef<number | null>(null);
  const loadId = caseParam === createdHere.current ? null : caseParam;

  const [data, reload, error] = useLoad(
    () => Promise.all([getMeta(), loadId ? getCase(loadId) : Promise.resolve(null)]),
    [loadId],
  );
  const [cases, reloadCases] = useLoad(getCases, []);
  const [bookings] = useLoad(getBookings, []);

  const [turns, setTurns] = useState<Turn[]>([]);
  const [caseId, setCaseId] = useState<number | null>(caseParam);
  const [scene, setScene] = useState(sceneParam);
  const [text, setText] = useState('');
  const [draftSource, setDraftSource] = useState<SourceMeta | null>(null);
  const [sending, setSending] = useState(false);

  const appliedDraftKey = useRef<string>('');
  useEffect(() => {
    if (caseParam) return;
    if (appliedDraftKey.current === location.key) return;
    const stateDraft = (location.state as { legalDraft?: LegalDraft } | null)?.legalDraft ?? null;
    const draft = stateDraft ?? consumeLegalDraft();
    if (!draft) return;
    appliedDraftKey.current = location.key;
    consumeLegalDraft();
    setCaseId(null);
    setTurns([]);
    setText(draft.text);
    if (draft.scene) setScene(draft.scene);
    setDraftSource(draft.source);
  }, [caseParam, location.key, location.state]);
  const [sheetOpen, setSheetOpen] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const meta = data?.[0];

  // 默认选中第一个案由，进入即可直接打字，不再把输入框锁死。
  useEffect(() => {
    if (!meta || caseParam) return;
    if (sceneParam && meta.scenes.some((s) => s.key === sceneParam)) {
      setScene(sceneParam);
      return;
    }
    setScene((cur) => cur || meta.scenes[0]?.key || '');
  }, [meta, caseParam, sceneParam]);

  useEffect(() => {
    if (!caseParam && caseId && createdHere.current === caseId) {
      setParams({ case: String(caseId) }, { replace: true });
    }
  }, [caseId, caseParam, setParams]);

  useEffect(() => {
    if (!caseParam) {
      if (createdHere.current === null) {
        setTurns([]);
        setCaseId(null);
      }
      return;
    }
    const c = data?.[1];
    if (c && c.id === caseParam) {
      setTurns(c.turns ?? []);
      setCaseId(c.id);
      setScene(c.scene);
    }
  }, [data, caseParam]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 有新消息就滚到底
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, sending]);

  const startNew = () => {
    createdHere.current = null;
    setCaseId(null);
    setTurns([]);
    setSheetOpen(false);
    navigate(BASE, { replace: true });
  };

  const openCase = (cid: number) => {
    createdHere.current = null;
    setSheetOpen(false);
    if (cid === caseId) return;
    navigate(`${BASE}?case=${cid}`, { replace: true });
  };

  const send = async (raw: string) => {
    const said = raw.trim();
    const activeScene = scene || meta?.scenes[0]?.key || '';
    if (!said || !activeScene || sending) return;
    setSending(true);
    const fromInput = raw === text;
    if (fromInput) {
      setText('');
      setDraftSource(null);
    }
    setTurns((t) => [...t, { id: -1, role: 'user', text: said } as Turn]);
    try {
      const c = await ask(said, activeScene, caseId);
      const isNew = !caseId;
      if (isNew) createdHere.current = c.id;
      setTurns(c.turns ?? []);
      setCaseId(c.id);
      setScene(c.scene);
      if (isNew) reloadCases();
    } catch (e) {
      setTurns((t) => t.filter((x) => x.id !== -1));
      if (fromInput || !text) setText(said);
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    if (!caseId) return;
    if (!window.confirm('删除这次卷宗记录？删了找不回来。')) return;
    try {
      await deleteCase(caseId);
      toast('这次卷宗删掉了');
      reloadCases();
      startNew();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  const activeBooking = bookings?.find(isBookingActive);
  const lawyerQs = new URLSearchParams();
  if (caseId) lawyerQs.set('case', String(caseId));
  if (scene) lawyerQs.set('scene', scene);
  const lawyerUrl = `${BASE}/lawyer${lawyerQs.toString() ? `?${lawyerQs.toString()}` : ''}`;

  const sceneName = meta?.scenes.find((s) => s.key === scene)?.name;
  const caseCount = cases?.length ?? 0;

  const menuItems: BillsMenuItem[] = [
    {
      key: 'new',
      label: '新建咨询',
      icon: <Plus size={17} strokeWidth={2} />,
      onClick: startNew,
    },
    {
      key: 'cases',
      label: caseCount > 0 ? `历史卷宗（${caseCount}）` : '历史卷宗',
      icon: <FolderOpen size={17} strokeWidth={2} />,
      onClick: () => setSheetOpen(true),
    },
    {
      key: 'docs',
      label: '文书起草',
      icon: <PenLine size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/docs`),
    },
    {
      key: 'lawyer',
      label: '预约社区律师',
      icon: <CalendarDays size={17} strokeWidth={2} />,
      onClick: () => navigate(lawyerUrl),
    },
    ...(caseId
      ? [
          {
            key: 'del',
            label: '删除本次卷宗',
            icon: <Trash2 size={17} strokeWidth={2} />,
            danger: true,
            dividerBefore: true,
            disabled: sending,
            onClick: () => void remove(),
          },
        ]
      : []),
  ];

  if (error) {
    return (
      <div className="r-page legal-page bl-page">
        <BillsHeader title="法律咨询" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  if (!meta) {
    return (
      <div className="r-page legal-page bl-page">
        <BillsHeader title="法律咨询" />
        <AskSkeleton withCase={!!caseParam} />
      </div>
    );
  }

  const examples = EXAMPLES[scene] ?? [];

  return (
    <div className="r-page legal-page bl-page">
      <BillsHeader
        title={caseId && sceneName ? `${sceneName}咨询` : '法律咨询'}
        right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />}
      />

      {/* 顶部常驻卷宗工具条（纯点击自动换行，不误拉侧边栏） */}
      <nav className="lg-a-dock" aria-label="法律工具栏">
        <button type="button" className="lg-a-dock-btn" onClick={() => setSheetOpen(true)}>
          <FolderOpen size={14} strokeWidth={2} aria-hidden="true" />
          卷宗
          {caseCount > 0 && <span className="lg-a-dock-cnt">{caseCount}</span>}
        </button>
        <Link className="lg-a-dock-btn" to={`${BASE}/docs`}>
          <PenLine size={14} strokeWidth={2} aria-hidden="true" />
          文书起草
        </Link>
        <Link className={`lg-a-dock-btn${activeBooking ? ' is-booked' : ''}`} to={lawyerUrl}>
          {activeBooking ? (
            <span className="lg-a-dock-dot" aria-hidden="true" />
          ) : (
            <CalendarDays size={14} strokeWidth={2} aria-hidden="true" />
          )}
          {activeBooking ? `已约 ${dayText(activeBooking.day)}` : '约律师'}
        </Link>
        {caseId && (
          <button type="button" className="lg-a-dock-btn is-soft" onClick={startNew}>
            <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
            新建
          </button>
        )}
      </nav>

      {/* 主滚动区：私密会客台 或 法律意见书流 */}
      <div className="r-scroll lg-chat">
        {turns.length === 0 ? (
          <section className="lg-a-welcome lg-a-in" style={{ '--i': 0 } as CSSProperties}>
            <span className="lg-a-seal" aria-hidden="true">
              <Scale size={24} strokeWidth={1.9} />
            </span>
            <span className="lg-a-lock">
              <LockKeyhole size={12} strokeWidth={2} aria-hidden="true" />
              仅本人可见 · 私密卷宗
            </span>
            <h2>说说你遇到的事</h2>
            <p>把时间、经过与手头证据写下来，为你整理结论、法律依据与下一步行动清单。</p>
            {examples.length > 0 && (
              <div key={scene} className="lg-a-prompts lg-a-fade">
                {examples.map((q) => (
                  <button key={q} type="button" className="lg-a-prompt" disabled={sending} onClick={() => void send(q)}>
                    <span>{q}</span>
                    <ArrowRight size={16} className="lg-a-prompt-ic" aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : (
          <>
            <span className="lg-a-case-tag">
              <LockKeyhole size={11} strokeWidth={2} aria-hidden="true" />
              {sceneName ? `${sceneName}卷宗 · ` : ''}仅本人可见
            </span>
            {turns.map((t, i) =>
              t.role === 'user' ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: 对话只往后加
                <div key={`${t.id}-${i}`} className="lg-a-me lg-a-fade">
                  {t.text}
                </div>
              ) : (
                <Opinion
                  key={t.id}
                  t={t}
                  lawyerUrl={lawyerUrl}
                  isNeighbor={scene === 'neighbor'}
                  needRepair={REPAIR_RE.test(t.text) || (i > 0 && REPAIR_RE.test(turns[i - 1]?.text ?? ''))}
                />
              ),
            )}
            {sending && (
              <div className="lg-a-drafting lg-a-fade" role="status" aria-label="正在拟定意见书">
                <span className="lg-a-pulse" aria-hidden="true" />
                正在查阅法条、拟定意见书，约十几秒…
              </div>
            )}
          </>
        )}
        <div ref={endRef} />
      </div>

      {/* 底部带案由的提问台 */}
      <form
        className="lg-a-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        {draftSource && (
          <div className="src-handoff-bar" style={{ marginBottom: 8 }}>
            <SourceBadge {...draftSource} />
            <span>已带入摘要，可直接发送咨询</span>
            <button
              type="button"
              style={{ marginLeft: 'auto', fontSize: 12, color: 'inherit', opacity: 0.7 }}
              onClick={() => setDraftSource(null)}
            >
              关闭
            </button>
          </div>
        )}
        {!caseId && (
          <AppleChipGroup
            layout="scroll"
            ariaLabel="选择案由"
            options={meta.scenes.map((s) => ({ value: s.key, label: s.name }))}
            value={scene}
            onChange={(next) => {
              if (!sending) setScene(next);
            }}
          />
        )}
        <div className="lg-a-input-bar">
          {caseId && sceneName && <span className="lg-a-input-tag">{sceneName}</span>}
          <textarea
            rows={1}
            value={text}
            maxLength={meta.question_max}
            disabled={sending}
            placeholder="写下时间、经过与手头证据…"
            onChange={(e) => setText(e.target.value)}
            aria-label="输入咨询内容"
          />
          <button type="submit" className="lg-a-send" disabled={!text.trim() || sending} aria-label="发送">
            <ArrowUp size={19} strokeWidth={2.5} />
          </button>
        </div>
      </form>

      {/* 历史卷宗抽屉 */}
      <BillsSheet open={sheetOpen} title="历史卷宗" subtitle="仅本人可见" onClose={() => setSheetOpen(false)}>
        <div className="lg-a-sheet-list">
          <Button block onClick={startNew}>
            <Plus size={17} />
            新建一宗咨询
          </Button>
          {!cases || cases.length === 0 ? (
            <p className="legal-muted" style={{ textAlign: 'center', padding: '18px 0 8px' }}>
              还没有历史卷宗
            </p>
          ) : (
            cases.map((c) => {
              const on = c.id === caseId;
              return (
                <button
                  key={c.id}
                  type="button"
                  className={`lg-a-case-row${on ? ' is-on' : ''}`}
                  onClick={() => openCase(c.id)}
                >
                  <div className="lg-a-case-row-tx">
                    <b>{c.title}</b>
                    <small>
                      {c.scene_name} · {dayText(c.updated_at)} · {c.count} 轮
                    </small>
                  </div>
                  {on && <Check size={17} strokeWidth={2.4} style={{ color: '#9a6b2f', flex: 'none' }} />}
                </button>
              );
            })
          )}
        </div>
      </BillsSheet>
    </div>
  );
}

/** 正式「法律意见书」卡片：结论 + 法条依据引用块 + 可勾选行动清单 + 起草文书/转律师 */
function Opinion({
  t,
  lawyerUrl,
  isNeighbor,
  needRepair,
}: {
  t: Turn;
  lawyerUrl: string;
  isNeighbor: boolean;
  needRepair: boolean;
}) {
  const [done, setDone] = useState<Record<number, boolean>>({});
  const toggle = (idx: number) => setDone((cur) => ({ ...cur, [idx]: !cur[idx] }));

  return (
    <article className="lg-a-brief lg-a-fade">
      <header className="lg-a-brief-head">
        <span className="lg-a-brief-title">
          <Scale size={14} strokeWidth={2.2} aria-hidden="true" />
          法律意见书
        </span>
        {t.label && <span className="lg-a-brief-stamp">{t.label}</span>}
      </header>

      {t.urgent && t.urgent_phone && (
        <a className="lg-urgent" href={`tel:${t.urgent_phone}`}>
          <Phone size={17} /> 人身安全受到威胁，请立即拨打 {t.urgent_phone}
        </a>
      )}

      <p className="lg-a-brief-text">{t.text}</p>

      {t.laws.length > 0 && (
        <div className="lg-a-laws">
          <h4 className="lg-a-subhead">
            <BookOpen size={13} strokeWidth={2.2} aria-hidden="true" />
            法律依据
          </h4>
          <ul>
            {t.laws.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </div>
      )}

      {t.steps.length > 0 && (
        <div className="lg-a-steps">
          <h4 className="lg-a-subhead">
            <ListChecks size={13} strokeWidth={2.2} aria-hidden="true" />
            下一步行动清单
          </h4>
          <ol className="lg-a-steps-list">
            {t.steps.map((s, idx) => {
              const checked = !!done[idx];
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: 意见书步骤顺序固定
                <li key={`${idx}-${s.slice(0, 12)}`}>
                  <button
                    type="button"
                    className={`lg-a-step-btn${checked ? ' is-done' : ''}`}
                    aria-pressed={checked}
                    onClick={() => toggle(idx)}
                  >
                    <span className="lg-a-step-num" aria-hidden="true">
                      {checked ? <Check size={12} strokeWidth={3} /> : idx + 1}
                    </span>
                    <span>{s}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>
      )}

      <div className="lg-a-brief-foot">
        <Link to={`${BASE}/docs`}>
          <PenLine size={14} strokeWidth={2} aria-hidden="true" />
          起草文书
        </Link>
        {isNeighbor && <Link to="/s/complaints/">去物业投诉</Link>}
        {needRepair && <Link to="/demo/tickets">去报事报修</Link>}
        <Link className="is-primary" to={lawyerUrl}>
          <UserRound size={14} strokeWidth={2} aria-hidden="true" />
          转社区律师
        </Link>
      </div>

      {t.disclaimer && <p className="lg-a-brief-disc">{t.disclaimer}</p>}
    </article>
  );
}

function AskSkeleton({ withCase }: { withCase: boolean }) {
  return (
    <Skeleton className="r-scroll lg-chat">
      {withCase ? (
        <>
          <div className="lg-a-me" style={{ width: '68%', background: '#f2f2f7' }}>
            <SkText widths={['100%', '52%']} size={15} gap={10} />
          </div>
          <div className="lg-a-brief">
            <Sk w={92} h={16} r={6} />
            <SkText widths={['96%', '92%', '84%', '46%']} size={15} gap={10} />
            <Sk w="100%" h={64} r={14} />
          </div>
        </>
      ) : (
        <div className="lg-a-welcome">
          <Sk w={52} h={52} r={17} />
          <Sk w={132} h={24} r={12} />
          <Sk w={164} h={24} r={8} />
          <Sk w="80%" h={14} r={6} />
          <div className="lg-a-prompts">
            <Sk w="100%" h={48} r={18} />
            <Sk w="100%" h={48} r={18} />
          </div>
        </div>
      )}
    </Skeleton>
  );
}
