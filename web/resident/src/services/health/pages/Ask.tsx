import {
  ArrowRight,
  CalendarDays,
  CalendarPlus,
  ClipboardList,
  Copy,
  FolderHeart,
  History,
  LockKeyhole,
  Phone,
  Plus,
  RotateCcw,
  Stethoscope,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AppleChipGroup,
  ApplePromptComposer,
  Button,
  ErrorState,
  Sk,
  Skeleton,
  SkText,
  SourceBadge,
  useLoad,
  useToast,
} from '../../../components';
import { consumeHealthSource, sendToFamilyPlan } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet } from '../../bills/BillsUi';
import {
  type AiMsg,
  ask,
  BASE,
  consentAsked,
  getChat,
  getChats,
  getConsent,
  getMeta,
  type Msg,
  makeSummary,
  type Sos,
  SUMMARY_FIELDS,
  type Summary,
} from '../api';
import { ConsentSheet, SosScreen, SummaryView } from './parts';

type TopicKey = 'common' | 'chronic' | 'family' | 'report';

const TOPICS: { value: TopicKey; label: string }[] = [
  { value: 'common', label: '常见不适' },
  { value: 'chronic', label: '慢病用药' },
  { value: 'family', label: '老人儿童' },
  { value: 'report', label: '体检复查' },
];

const EXAMPLES: Record<TopicKey, string[]> = {
  common: [
    '最近两天有点头晕乏力，早上起床时更明显，需要注意什么？',
    '昨晚开始喉咙痛伴低烧 37.8℃，居家怎么观察和护理？',
    '饭后胃胀反酸持续三天了，需要去医院做检查吗？',
  ],
  chronic: [
    '平时在吃降压药，今天测血压 148/92 mmHg 需要加药吗？',
    '空腹血糖 6.6 mmol/L，日常饮食和复查应该怎么安排？',
    '感冒药和日常补充的维生素 D 可以一起吃吗？',
  ],
  family: [
    '家里老人最近上下楼膝盖酸痛，居家怎么安全缓解？',
    '孩子晚上咳嗽比较频繁但没发烧，什么情况需要去医院？',
    '最近睡眠比较浅、半夜容易醒，有什么调理建议？',
  ],
  report: [
    '体检提示甲状腺结节 3 类，多久复查一次比较合适？',
    '血常规显示白细胞略偏高，需要马上吃抗生素吗？',
    '帮我把最近的症状整理成一份清晰的就医自述卡。',
  ],
};

function formatSummaryText(summary: Summary): string {
  return Object.entries(SUMMARY_FIELDS)
    .map(([k, name]) => `${name}：${summary[k] ?? '未提到'}`)
    .join('\n');
}

/** AI 问诊（1:1 复刻法律咨询纯白苹果会客台：快捷工具条 + 极简欢迎卡 + 场景滑块提问台 + 分层分诊意见卡） */
export default function Ask() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const chatParam = Number(params.get('chat')) || null;

  const [data, reload, error] = useLoad(
    () => Promise.all([getMeta(), getConsent(), chatParam ? getChat(chatParam) : Promise.resolve(null)]),
    [chatParam],
  );
  const [chats] = useLoad(getChats);
  const [topic, setTopic] = useState<TopicKey>('common');
  const [messages, setMessages] = useState<Msg[]>([]);
  const [chatId, setChatId] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sos, setSos] = useState<Sos | null>(null);
  const [told, setTold] = useState(0);
  const [handoffText, setHandoffText] = useState<string | null>(null);
  const [askingConsent, setAskingConsent] = useState(true);
  const [fromSource] = useState(consumeHealthSource);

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
  const recordCount = chats?.length ?? 0;

  const restart = () => {
    if (sending) return;
    setText('');
    setMessages([]);
    setChatId(null);
    setHandoffText(null);
    setSummary(null);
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
      label: '新建问诊',
      icon: <Plus size={17} strokeWidth={2} />,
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
      key: 'book',
      label: '预约社区医生',
      icon: <CalendarDays size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/book`),
    },
    {
      key: 'archive',
      label: '查看健康档案',
      icon: <FolderHeart size={17} strokeWidth={2} />,
      onClick: () => navigate('/s/health-archive/'),
    },
    {
      key: 'records',
      label: '问诊记录与隐私',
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

  const examples = EXAMPLES[topic];

  return (
    <div className="r-page hl-page bl-page hl-chat-page">
      <BillsHeader title="AI 问诊" right={<BillsGlassMenu items={menuItems} ariaLabel="更多操作" />} />

      {/* 顶部常驻苹果快捷工具条（1:1 复刻法律咨询 lg-a-dock） */}
      <nav className="hl-d-dock" aria-label="问诊工具栏">
        <Link className="hl-d-dock-btn" to={`${BASE}/records`}>
          <History size={14} strokeWidth={2} aria-hidden="true" />
          问诊记录
          {recordCount > 0 && <span className="hl-d-dock-cnt">{recordCount}</span>}
        </Link>
        <Link className="hl-d-dock-btn" to="/s/health-archive/">
          <FolderHeart size={14} strokeWidth={2} aria-hidden="true" />
          健康档案
        </Link>
        <Link className="hl-d-dock-btn" to={`${BASE}/book`}>
          <CalendarDays size={14} strokeWidth={2} aria-hidden="true" />
          约社医
        </Link>
        {messages.length > 0 && (
          <button type="button" className="hl-d-dock-btn is-soft" disabled={sending} onClick={restart}>
            <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
            新建
          </button>
        )}
      </nav>

      {/* 主滚动区：极简苹果会客台 或 分层分诊意见流 */}
      <div className="r-scroll hl-chat">
        {fromSource && (
          <div className="src-handoff-bar hl-a-fade" style={{ marginBottom: 0 }}>
            <div className="src-handoff-left">
              <SourceBadge {...fromSource} />
              <span>已带入上下文</span>
            </div>
          </div>
        )}

        {messages.length === 0 ? (
          <section className="hl-d-welcome hl-a-fade" style={{ '--i': 0 } as CSSProperties}>
            <span className="hl-d-seal" aria-hidden="true">
              <Stethoscope size={24} strokeWidth={1.9} />
            </span>
            <span className="hl-d-lock">
              <LockKeyhole size={12} strokeWidth={2} aria-hidden="true" />
              {consent.agreed ? '仅本人可见 · 记录保存 30 天' : '仅本人可见 · 私密自查'}
            </span>
            <h2>哪里不舒服？</h2>
            <p>说说症状、持续时间与伴随表现，为你整理分诊建议与可带给医生看的就医自述卡。</p>
            <div key={topic} className="hl-d-prompts hl-a-fade">
              {examples.map((q) => (
                <button key={q} type="button" className="hl-d-prompt" disabled={sending} onClick={() => void send(q)}>
                  <span>{q}</span>
                  <ArrowRight size={16} className="hl-d-prompt-ic" aria-hidden="true" />
                </button>
              ))}
            </div>
          </section>
        ) : (
          <>
            <span className="hl-d-case-tag">
              <LockKeyhole size={11} strokeWidth={2} aria-hidden="true" />
              {consent.agreed ? '私密问诊 · 仅本人可见' : '本次对话不保存'}
            </span>
            {messages.map((m, i) =>
              m.role === 'user' ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: 消息只往后追加
                <div key={`u-${i}`} className="hl-a-me hl-a-fade">
                  {m.text}
                </div>
              ) : (
                // biome-ignore lint/suspicious/noArrayIndexKey: 消息只往后追加
                <AiCard
                  key={`a-${i}`}
                  m={m}
                  onSos={reopenSos}
                  onSummary={() => void openSummary()}
                  onBook={() => navigate(`${BASE}/book`)}
                />
              ),
            )}
            {sending && (
              <div className="hl-a-thinking hl-a-fade" role="status" aria-label="正在分析">
                <span className="hl-a-pulse" aria-hidden="true" />
                正在分析症状与分诊建议…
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

      {/* 底部带场景滑块的苹果提问台（1:1 复刻法律咨询 lg-a-composer） */}
      <form
        className="hl-a-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        {messages.length === 0 ? (
          <AppleChipGroup<TopicKey>
            layout="scroll"
            variant="chips"
            ariaLabel="选择问诊方向"
            options={TOPICS}
            value={topic}
            onChange={(next) => {
              if (!sending) setTopic(next);
            }}
          />
        ) : (
          <div className="hl-a-quick">
            <button type="button" className="is-teal" disabled={sending} onClick={() => void openSummary()}>
              <ClipboardList size={13} strokeWidth={2.2} aria-hidden="true" />
              就医自述卡
            </button>
            <button type="button" disabled={sending} onClick={() => navigate(`${BASE}/book`)}>
              <CalendarDays size={13} strokeWidth={2.2} aria-hidden="true" />
              约社医
            </button>
            <button type="button" disabled={sending} onClick={restart}>
              <RotateCcw size={13} strokeWidth={2.2} aria-hidden="true" />
              新建
            </button>
          </div>
        )}
        <ApplePromptComposer
          value={text}
          onChange={setText}
          onSubmit={() => void send(text)}
          maxLength={500}
          loading={sending}
          disabled={sending}
          placeholder="说说哪里不舒服、持续多久…"
          ariaLabel="输入症状"
        />
      </form>

      {/* 就医自述卡弹窗 */}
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

/** 分层分诊意见卡（1:1 复刻法律意见书卡片层次） */
function AiCard({
  m,
  onSos,
  onSummary,
  onBook,
}: {
  m: AiMsg;
  onSos: (s: AiMsg['emergency']) => void;
  onSummary: () => void;
  onBook: () => void;
}) {
  const t = m.triage;
  return (
    <article className="hl-a-reply hl-a-fade">
      {t && !m.emergency && (
        <div className={`hl-d-triage-head is-${t.level}`}>
          <span className="hl-a-triage-badge">{t.level_name}</span>
          {t.dept && <span className="hl-a-triage-dept">参考科室 · {t.dept}</span>}
        </div>
      )}
      <p className="hl-a-reply-text">{m.text}</p>
      {m.emergency && (
        <button type="button" className="hl-a-call" onClick={() => onSos(m.emergency)}>
          <Phone size={16} />
          紧急拨打 {m.emergency.phone}
        </button>
      )}
      {t && !m.emergency && (
        <div className={`hl-a-triage is-${t.level}`}>
          {t.reason && <p>{t.reason}</p>}
          {t.tips.length > 0 && (
            <ul>
              {t.tips.map((tip) => (
                <li key={tip}>{tip}</li>
              ))}
            </ul>
          )}
          <div className="hl-d-triage-acts">
            <button type="button" className="hl-a-sum-btn" onClick={onSummary}>
              <ClipboardList size={14} strokeWidth={2} aria-hidden="true" />
              就医自述卡
            </button>
            <button type="button" className="hl-d-book-btn" onClick={onBook}>
              <CalendarDays size={14} strokeWidth={2} aria-hidden="true" />
              去约社医
            </button>
          </div>
        </div>
      )}
    </article>
  );
}

function AskSkeleton({ withChat }: { withChat: boolean }) {
  return (
    <Skeleton className="r-scroll hl-chat">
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
        <div className="hl-d-welcome">
          <Sk w={52} h={52} r={17} />
          <Sk w={160} h={24} r={12} />
          <Sk w={132} h={26} r={8} />
          <Sk w="82%" h={14} r={6} />
          <div className="hl-d-prompts">
            <Sk w="100%" h={52} r={18} />
            <Sk w="100%" h={52} r={18} />
            <Sk w="100%" h={52} r={18} />
          </div>
        </div>
      )}
    </Skeleton>
  );
}
