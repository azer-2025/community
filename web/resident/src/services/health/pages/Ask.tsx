import { ArrowUp, CalendarPlus, Lock, RotateCcw, UserRound } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import {
  type AiMsg,
  ask,
  BASE,
  getChat,
  getConsent,
  getMeta,
  type Handoff,
  LEVEL_TONE,
  type Msg,
  makeSummary,
  refer,
  type Sos,
} from '../api';
import { SosScreen, TopNote } from './parts';

/** 症状自查（A4-41）：一问一答，AI 回答下面都有「仅供参考」（A5-43）；危急整屏提示拨 120；拿不准的请家庭医生看看。 */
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
  /** 点对话里的「拨打 120」再打开危急提示：不重复说通知了家人 */
  const reopenSos = (x: Sos | null) => {
    setSos(x);
    setTold(0);
  };
  const [handoff, setHandoff] = useState<Handoff | null>(null);
  const [referred, setReferred] = useState(false);
  const [referring, setReferring] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const sentQ = useRef(false);

  useEffect(() => {
    const chat = data?.[2];
    if (chat) {
      setMessages(chat.messages ?? []);
      setChatId(chat.id);
    }
  }, [data]);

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
    setHandoff(null);
    try {
      const r = await ask(said, chatId, history);
      setMessages((m) => [...m.slice(0, -1), ...r.messages]);
      setChatId(r.chat_id);
      if (r.messages[1].emergency) {
        setSos(r.messages[1].emergency);
        setTold(r.family_told);
      }
      setHandoff(r.handoff);
      setReferred(false);
    } catch (e) {
      setMessages((m) => m.slice(0, -1));
      setText(said);
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };

  // 从首页常见症状、管家的服务卡带过来的话，进来自动发出去
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在加载完成时发一次
  useEffect(() => {
    const q = params.get('q');
    if (data && q && !sentQ.current && !chatParam) {
      sentQ.current = true;
      setParams({}, { replace: true });
      void send(q);
    }
  }, [data]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) {
    return (
      <div className="r-page hl-page hl-chat-page">
        <NavBar title="症状自查" />
        <AskSkeleton withChat={!!chatParam} />
      </div>
    );
  }
  const [meta, consent] = data;
  const plain = messages.map((m) => ({ role: m.role, text: m.text }));
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.text ?? '';

  const restart = () => {
    setMessages([]);
    setChatId(null);
    setHandoff(null);
    if (chatParam) navigate(`${BASE}/ask`, { replace: true });
  };

  const goBook = (dept: string) =>
    navigate(`${BASE}/book${dept ? `?dept=${encodeURIComponent(dept)}` : ''}`, {
      state: { chatId: consent.agreed ? chatId : null, history: consent.agreed ? [] : plain },
    });

  const askDoctor = async () => {
    setReferring(true);
    try {
      const { summary } = await makeSummary(consent.agreed ? chatId : null, consent.agreed ? [] : plain);
      await refer(lastUser, consent.agreed ? chatId : null, summary);
      setReferred(true);
      toast(`已发给${handoff?.doctor}医生，回复了会发消息告诉您`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setReferring(false);
    }
  };

  return (
    <div className="r-page hl-page hl-chat-page">
      <NavBar
        title="症状自查"
        right={
          messages.length > 0 && (
            <button type="button" className="hl-nav-btn" onClick={restart}>
              <RotateCcw size={16} />
              重新问
            </button>
          )
        }
      />
      <div className="r-scroll hl-chat">
        <TopNote text={meta.page_disclaimer} />
        {!consent.agreed && (
          <p className="hl-unsaved">
            <Lock size={14} />
            您没有同意保存健康信息，这次问诊离开页面就不保留
          </p>
        )}
        {messages.length === 0 && (
          <div className="hl-ai-row hl-in">
            <div className="hl-bubble ai">
              您好，我是{meta.center}的 AI 导诊助手。说说哪里不舒服、有多久了，我帮您看看该怎么办。
            </div>
          </div>
        )}
        {messages.map((m, i) =>
          m.role === 'user' ? (
            // biome-ignore lint/suspicious/noArrayIndexKey: 对话只往后加，不重排
            <div key={i} className="hl-user-row hl-pop">
              <div className="hl-bubble user">{m.text}</div>
            </div>
          ) : (
            // biome-ignore lint/suspicious/noArrayIndexKey: 对话只往后加，不重排
            <AiBubble key={i} m={m} onBook={goBook} onSos={reopenSos} />
          ),
        )}
        {sending && (
          <div className="hl-ai-row">
            <div className="hl-bubble ai hl-typing" role="status" aria-label="AI 正在想">
              <i />
              <i />
              <i />
            </div>
          </div>
        )}
        {handoff && !sending && (
          <div className="hl-handoff hl-pop">
            <span className="hl-handoff-ic">
              <UserRound size={20} />
            </span>
            <p>{handoff.text}</p>
            {handoff.doctor ? (
              <Button block loading={referring} disabled={referred} onClick={askDoctor}>
                {referred ? `已发给${handoff.doctor}医生` : `请${handoff.doctor}医生看看`}
              </Button>
            ) : (
              <Button block onClick={() => goBook('全科')}>
                约全科医生
              </Button>
            )}
          </div>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="hl-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <input
          value={text}
          maxLength={500}
          placeholder="说说哪里不舒服、多久了"
          onChange={(e) => setText(e.target.value)}
          aria-label="输入症状"
        />
        <button type="submit" disabled={!text.trim() || sending} aria-label="发送">
          <ArrowUp size={20} strokeWidth={2.6} />
        </button>
      </form>
      {sos && <SosScreen sos={sos} told={told} onClose={() => setSos(null)} />}
    </div>
  );
}

/**
 * 还没读出来：顶上免责照常显示；打开以前的问诊画一问（右边蓝气泡）一答（左边灰气泡几行 + 分诊结果），
 * 新开的画开场那一个灰气泡。底下输入框照常显示。
 */
function AskSkeleton({ withChat }: { withChat: boolean }) {
  return (
    <>
      <Skeleton className="r-scroll hl-chat">
        <TopNote />
        {withChat ? (
          <>
            <div className="hl-user-row">
              <div className="hl-bubble user hl-sk-user">
                <Sk w={120} h={17} r={6} style={{ margin: '3px 0' }} />
              </div>
            </div>
            <div className="hl-ai-row">
              <div className="hl-bubble ai" style={{ width: '86%' }}>
                <SkText widths={['94%', '88%', '96%', '52%']} size={17} gap={9} style={{ padding: '3px 0' }} />
                <Sk w="100%" h={74} r={14} style={{ marginTop: 12 }} />
              </div>
            </div>
          </>
        ) : (
          <div className="hl-ai-row">
            <div className="hl-bubble ai" style={{ width: '78%' }}>
              <SkText widths={['92%', '86%', '74%']} size={17} gap={9} style={{ padding: '3px 0' }} />
            </div>
          </div>
        )}
      </Skeleton>
      <div className="hl-input">
        <input disabled placeholder="说说哪里不舒服、多久了" aria-label="输入症状" />
        <button type="button" disabled aria-label="发送">
          <ArrowUp size={20} strokeWidth={2.6} />
        </button>
      </div>
    </>
  );
}

function AiBubble({
  m,
  onBook,
  onSos,
}: {
  m: AiMsg;
  onBook: (dept: string) => void;
  onSos: (s: AiMsg['emergency']) => void;
}) {
  const t = m.triage;
  return (
    <div className="hl-ai-row hl-pop">
      <div className="hl-bubble ai">
        {m.text}
        {m.emergency && (
          <button type="button" className="hl-call-mini" onClick={() => onSos(m.emergency)}>
            拨打 {m.emergency.phone}
          </button>
        )}
        {t && !m.emergency && (
          <div className={`hl-triage ${LEVEL_TONE[t.level]}`}>
            <div className="hl-triage-head">
              <b>{t.level_name}</b>
              {t.dept && <span>推荐 {t.dept}</span>}
            </div>
            {t.reason && <p>{t.reason}</p>}
            {t.tips.length > 0 && (
              <ul>
                {t.tips.map((tip) => (
                  <li key={tip}>{tip}</li>
                ))}
              </ul>
            )}
            {(t.level === 'clinic' || t.level === 'home') && (
              <button type="button" className="hl-triage-go" onClick={() => onBook(t.dept)}>
                <CalendarPlus size={16} />
                约本中心{t.dept || '全科'}医生
              </button>
            )}
          </div>
        )}
        <span className="hl-ref">
          <em>AI 生成</em>
          {m.disclaimer}
        </span>
      </div>
    </div>
  );
}
