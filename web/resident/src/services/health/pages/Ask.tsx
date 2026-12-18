import {
  ArrowUp,
  CalendarPlus,
  ClipboardList,
  Copy,
  FolderHeart,
  History,
  LockKeyhole,
  Phone,
  RotateCcw,
  Stethoscope,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, SkText, SourceBadge, useLoad, useToast } from '../../../components';
import { consumeHealthSource, sendToFamilyPlan } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet } from '../../bills/BillsUi';
import {
  type AiMsg,
  ask,
  BASE,
  consentAsked,
  getChat,
  getConsent,
  getMeta,
  type Level,
  type Msg,
  makeSummary,
  type Sos,
  SUMMARY_FIELDS,
  type Summary,
} from '../api';
import { ConsentSheet, SosScreen, SummaryView } from './parts';

const SYMPTOMS = ['头晕', '咳嗽发烧', '胃不舒服', '腰腿疼', '睡不好', '牙疼'] as const;
const DURATIONS = ['刚出现', '两三天了', '超过一周'] as const;
const METER: { level: Level; label: string }[] = [
  { level: 'home', label: '居家观察' },
  { level: 'clinic', label: '建议就诊' },
  { level: 'hospital', label: '尽快就医' },
  { level: 'emergency', label: '紧急120' },
];

function formatSummaryText(summary: Summary): string {
  return Object.entries(SUMMARY_FIELDS)
    .map(([k, name]) => `${name}：${summary[k] ?? '未提到'}`)
    .join('\n');
}

/** 纯 AI 症状自查与分诊台：不接入真实医院挂号；提供 4 级分诊灯、症状速选、危急 120 提示与可复制「就医自述卡」。 */
export default function Ask() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const chatParam = Number(params.get('chat')) || null;

  const [data, reload, error] = useLoad(
    () => Promise.all([getMeta(), getConsent(), chatParam ? getChat(chatParam) : Promise.resolve(null)]),
    [chatParam],
  );
  const [messages, setMessages] = useState<Msg[]>([]);
  const [chatId, setChatId] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sos, setSos] = useState<Sos | null>(null);
  const [told, setTold] = useState(0);
  const [handoffText, setHandoffText] = useState<string | null>(null);
  const [askingConsent, setAskingConsent] = useState(true);
  const [fromSource] = useState(consumeHealthSource);

  // 空态症状 + 持续时间速选
  const [picked, setPicked] = useState<string[]>([]);
  const [duration, setDuration] = useState('');

  // 就医自述卡弹窗
  const [sumOpen, setSumOpen] = useState(false);
  const [sumLoading, setSumLoading] = useState(false);
  const [summary, setSummary] = useState<Summary | null>(null);

  const endRef = useRef<HTMLDivElement>(null);
  const sentQ = useRef(false);

  const reopenSos = (x: Sos | null) => {
    setSos(x);
    setTold(0);
  };

  useEffect(() => {
    if (!chatParam) return;
    const chat = data?.[2];
    if (chat && chat.id === chatParam) {
      setMessages(chat.messages ?? []);
      setChatId(chat.id);
      if (chat.summary) setSummary(chat.summary);
    }
  }, [data, chatParam]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 消息变了就滚到底
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, sending]);

  const send = async (raw: string) => {
    const said = raw.trim();
    if (!said || sending) return;
    const history = data?.[1].agreed ? [] : messages.map((m) => ({ role: m.role, text: m.text }));
    setMessages((m) => [...m, { role: 'user', text: said }]);
    setText('');
    setPicked([]);
    setDuration('');
    setSending(true);
    setHandoffText(null);
    try {
      const r = await ask(said, chatId, history);
      setMessages((m) => [...m.slice(0, -1), ...r.messages]);
      setChatId(r.chat_id);
      if (r.messages[1].emergency) {
        setSos(r.messages[1].emergency);
        setTold(r.family_told);
      }
      setHandoffText(r.handoff?.text ?? null);
    } catch (e) {
      setMessages((m) => m.slice(0, -1));
      setText(said);
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };

  // 从外部带 ?q= 进入时自动发出去
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在加载完成时发一次
  useEffect(() => {
    const q = params.get('q');
    if (data && q && !sentQ.current && !chatParam) {
      sentQ.current = true;
      setParams({}, { replace: true });
      void send(q);
    }
  }, [data]);

  const activeLevel: Level | null = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.role !== 'ai') continue;
      if (m.emergency) return 'emergency';
      if (m.triage?.level) return m.triage.level;
    }
    return null;
  }, [messages]);

  const composed = useMemo(() => {
    if (picked.length === 0) return '';
    const base = picked.join('、');
    return duration ? `${base}，持续${duration}` : base;
  }, [picked, duration]);

  const toggleSymptom = (s: string) => setPicked((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

  if (error) {
    return (
      <div className="r-page hl-page bl-page">
        <BillsHeader title="AI 问诊" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }

  if (!data) {
    return (
      <div className="r-page hl-page bl-page">
        <BillsHeader title="AI 问诊" />
        <AskSkeleton withChat={!!chatParam} />
      </div>
    );
  }

  const [meta, consent] = data;
  const plain = messages.map((m) => ({ role: m.role, text: m.text }));

  const restart = () => {
    if (sending) return;
    setText('');
    setMessages([]);
    setChatId(null);
    setHandoffText(null);
    setSummary(null);
    setPicked([]);
    setDuration('');
    if (chatParam) navigate(BASE, { replace: true });
  };

  const openSummary = async () => {
    if (messages.length === 0) return;
    setSumOpen(true);
    setSumLoading(true);
    try {
      const res = await makeSummary(consent.agreed ? chatId : null, consent.agreed ? [] : plain);
      setSummary(res.summary);
    } catch (e) {
      toast((e as Error).message, 'err');
      setSumOpen(false);
    } finally {
      setSumLoading(false);
    }
  };

  const copySummary = async () => {
    if (!summary) return;
    try {
      await navigator.clipboard.writeText(formatSummaryText(summary));
      toast('已复制就医自述卡，看病时可直接给医生看');
    } catch {
      toast('复制失败，请手动长按文字复制', 'err');
    }
  };

  const menuItems: BillsMenuItem[] = [
    {
      key: 'new',
      label: '新建自查',
      icon: <RotateCcw size={17} strokeWidth={2} />,
      disabled: sending,
      onClick: restart,
    },
    {
      key: 'summary',
      label: '生成就医自述卡',
      icon: <ClipboardList size={17} strokeWidth={2} />,
      disabled: messages.length === 0 || sending,
      onClick: () => void openSummary(),
    },
    {
      key: 'archive',
      label: '查看健康档案',
      icon: <FolderHeart size={17} strokeWidth={2} />,
      onClick: () => navigate('/s/health-archive/'),
    },
    {
      key: 'records',
      label: '记录与隐私设置',
      icon: <History size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/records`),
    },
    {
      key: 'sos',
      label: `紧急拨打 ${meta.phone}`,
      icon: <Phone size={17} strokeWidth={2} />,
      danger: true,
      dividerBefore: true,
      onClick: () => {
        window.location.href = `tel:${meta.phone}`;
      },
    },
  ];

  const activeLabel = METER.find((x) => x.level === activeLevel)?.label;

  return (
    <div className="r-page hl-page bl-page hl-chat-page">
      <BillsHeader title="AI 问诊" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />

      {/* 顶部常驻「4 级分诊灯」 */}
      <section className="hl-a-meter" aria-label="实时分诊等级">
        <div className="hl-a-meter-head">
          <span>
            当前分诊：<b>{activeLabel ?? '待描述症状'}</b>
          </span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <LockKeyhole size={11} strokeWidth={2} aria-hidden="true" />
            {consent.agreed ? '记录保存 30 天' : '仅本次不保存'}
          </span>
        </div>
        <div className="hl-a-meter-grid">
          {METER.map((m) => {
            const on = activeLevel === m.level;
            return (
              <div key={m.level} className={`hl-a-seg is-${m.level}${on ? ' is-on' : ''}`}>
                {on && <span className="hl-a-seg-dot" aria-hidden="true" />}
                <span>{m.label}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* 主滚动区 */}
      <div className="r-scroll hl-chat">
        <p className="hl-a-note">AI 仅作健康咨询与分诊参考，不开药、不代替医生诊断，不接入医院挂号。</p>
        {fromSource && (
          <div className="src-handoff-bar hl-a-fade" style={{ marginBottom: 0 }}>
            <div className="src-handoff-left">
              <SourceBadge {...fromSource} />
              <span>已带入上下文</span>
            </div>
          </div>
        )}

        {messages.length === 0 ? (
          <section className="hl-a-welcome hl-a-fade">
            <span className="hl-a-emblem" aria-hidden="true">
              <Stethoscope size={24} strokeWidth={1.9} />
            </span>
            <h2>哪里不舒服？</h2>
            <p>点选常见症状与持续时间，或直接在下方输入，为你评估分诊建议并生成可带去看的就医自述卡。</p>

            <div className="hl-a-guide">
              <div className="hl-a-group">
                <span className="hl-a-group-label">常见症状（可多选）</span>
                <div className="hl-a-picks">
                  {SYMPTOMS.map((s) => {
                    const on = picked.includes(s);
                    return (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={on}
                        className={`hl-a-pick${on ? ' is-on' : ''}`}
                        onClick={() => toggleSymptom(s)}
                      >
                        {s}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="hl-a-group">
                <span className="hl-a-group-label">持续多久（选填）</span>
                <div className="hl-a-picks">
                  {DURATIONS.map((d) => {
                    const on = duration === d;
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        className={`hl-a-pick is-dur${on ? ' is-on' : ''}`}
                        onClick={() => setDuration(on ? '' : d)}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>

              {composed && (
                <div className="hl-a-preview hl-a-fade">
                  <span>{composed}</span>
                  <button type="button" onClick={() => void send(composed)}>
                    开始自查
                  </button>
                </div>
              )}
            </div>

            <a className="hl-a-sos-line" href={`tel:${meta.phone}`}>
              <span>胸口剧痛、说话不清、喘不上气？</span>
              <b>拨打 {meta.phone}</b>
            </a>
          </section>
        ) : (
          <>
            {messages.map((m, i) =>
              m.role === 'user' ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: 消息只往后追加
                <div key={`u-${i}`} className="hl-a-me hl-a-fade">
                  {m.text}
                </div>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: 消息只往后追加
                <AiCard key={`a-${i}`} m={m} onSos={reopenSos} onSummary={() => void openSummary()} />
              ),
            )}
            {sending && (
              <div className="hl-a-thinking hl-a-fade" role="status" aria-label="正在分析">
                <span className="hl-a-pulse" aria-hidden="true" />
                正在分析症状与分诊等级…
              </div>
            )}
            {handoffText && !sending && (
              <div className="hl-a-handoff hl-a-fade">
                <p>{handoffText}</p>
                <button type="button" className="hl-a-sum-btn" onClick={() => void openSummary()}>
                  <ClipboardList size={15} strokeWidth={2} aria-hidden="true" />
                  生成就医自述卡
                </button>
              </div>
            )}
          </>
        )}
        <div ref={endRef} />
      </div>

      {/* 底部输入台 */}
      <form
        className="hl-a-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        {messages.length > 0 && (
          <div className="hl-a-quick">
            <button type="button" className="is-teal" disabled={sending} onClick={() => void openSummary()}>
              <ClipboardList size={13} strokeWidth={2.2} aria-hidden="true" />
              就医自述卡
            </button>
            <button type="button" disabled={sending} onClick={restart}>
              <RotateCcw size={13} strokeWidth={2.2} aria-hidden="true" />
              新建自查
            </button>
          </div>
        )}
        <div className="hl-a-bar">
          <input
            value={text}
            disabled={sending}
            maxLength={500}
            placeholder="说说哪里不舒服、持续多久…"
            onChange={(e) => setText(e.target.value)}
            aria-label="输入症状"
          />
          <button type="submit" className="hl-a-send" disabled={!text.trim() || sending} aria-label="发送">
            <ArrowUp size={19} strokeWidth={2.5} />
          </button>
        </div>
      </form>

      {/* 就医自述卡弹窗（复用 makeSummary，一键复制给医生看） */}
      <BillsSheet
        open={sumOpen}
        title="就医自述卡"
        subtitle="复制后可带去线下给医生参考"
        onClose={() => setSumOpen(false)}
      >
        <div className="hl-a-sheet-body">
          {sumLoading || !summary ? (
            <Skeleton>
              <SkText widths={['42%', '92%', '38%', '86%', '46%', '94%']} size={14} gap={11} />
            </Skeleton>
          ) : (
            <>
              <SummaryView summary={summary} />
              <Button block onClick={() => void copySummary()}>
                <Copy size={16} />
                一键复制，给医生看
              </Button>
              <Button
                kind="ghost"
                block
                onClick={() => {
                  setSumOpen(false);
                  sendToFamilyPlan(navigate, {
                    title: '就医复查提醒',
                    content: formatSummaryText(summary).slice(0, 220),
                    source: { kind: 'link', label: 'AI 问诊', to: BASE },
                  });
                }}
              >
                <CalendarPlus size={16} />
                加入家庭规划（就医提醒）
              </Button>
              <Button
                kind="ghost"
                block
                onClick={() => {
                  setSumOpen(false);
                  navigate('/s/health-archive/');
                }}
              >
                <FolderHeart size={16} />
                去健康档案核对病史
              </Button>
              <p className="hl-a-sheet-note">以上由 AI 整理自本次对话，仅供参考，就诊前请核对真实情况。</p>
            </>
          )}
        </div>
      </BillsSheet>

      {!consent.agreed && askingConsent && !consentAsked.get() && (
        <ConsentSheet
          consent={consent}
          onDone={() => {
            setAskingConsent(false);
            reload();
          }}
        />
      )}
      {sos && <SosScreen sos={sos} told={told} onClose={() => setSos(null)} />}
    </div>
  );
}

function AiCard({ m, onSos, onSummary }: { m: AiMsg; onSos: (s: AiMsg['emergency']) => void; onSummary: () => void }) {
  const t = m.triage;
  return (
    <article className="hl-a-reply hl-a-fade">
      <p className="hl-a-reply-text">{m.text}</p>
      {m.emergency && (
        <button type="button" className="hl-a-call" onClick={() => onSos(m.emergency)}>
          <Phone size={16} />
          拨打 {m.emergency.phone}
        </button>
      )}
      {t && !m.emergency && (
        <div className={`hl-a-triage is-${t.level}`}>
          <div className="hl-a-triage-top">
            <span className="hl-a-triage-badge">{t.level_name}</span>
            {t.dept && <span className="hl-a-triage-dept">参考科室：{t.dept}</span>}
          </div>
          {t.reason && <p>{t.reason}</p>}
          {t.tips.length > 0 && (
            <ul>
              {t.tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          )}
          <button type="button" className="hl-a-sum-btn" onClick={onSummary}>
            <ClipboardList size={14} strokeWidth={2} aria-hidden="true" />
            生成就医自述卡
          </button>
        </div>
      )}
      <span className="hl-a-disc">AI 生成 · {m.disclaimer}</span>
    </article>
  );
}

function AskSkeleton({ withChat }: { withChat: boolean }) {
  return (
    <Skeleton className="r-scroll hl-chat">
      <Sk w="100%" h={48} r={12} />
      {withChat ? (
        <>
          <div className="hl-a-me" style={{ width: '62%', background: '#f2f2f7' }}>
            <SkText widths={['100%', '48%']} size={15} gap={9} />
          </div>
          <div className="hl-a-reply">
            <SkText widths={['94%', '88%', '64%']} size={15} gap={9} />
            <Sk w="100%" h={78} r={14} />
          </div>
        </>
      ) : (
        <div className="hl-a-welcome">
          <Sk w={50} h={50} r={16} />
          <Sk w={140} h={24} r={8} />
          <Sk w="82%" h={14} r={6} />
          <Sk w="100%" h={186} r={22} />
        </div>
      )}
    </Skeleton>
  );
}
