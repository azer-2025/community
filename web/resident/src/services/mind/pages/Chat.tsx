import { ArrowUp, HeartHandshake, Phone } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { BASE, getMeta, getTurns, type Hotline, say, type Turn } from '../api';
import { SafetySheet } from './parts';

/** 倾诉：一问一答，共情不说教。识别到高风险立即弹出援助热线、提供转专业咨询师。 */
export default function Chat() {
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getTurns(), getMeta()]));
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [sheet, setSheet] = useState<Hotline[] | null>(null);
  const [suggest, setSuggest] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (data) setTurns(data[0]);
  }, [data]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 有新消息就滚到底
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [turns, sending]);

  const send = async () => {
    const said = text.trim();
    if (!said || sending) return;
    setSending(true);
    setText('');
    try {
      const r = await say(said);
      setTurns((t) => [...t, ...r.turns]);
      if (r.risk === 'high') setSheet(r.hotlines);
      setSuggest(r.refer);
    } catch (e) {
      setText(said);
      toast((e as Error).message, 'err');
    } finally {
      setSending(false);
    }
  };

  if (error)
    return (
      <div className="r-page mi-page">
        <NavBar title="倾诉" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  if (!data)
    return (
      <div className="r-page mi-page">
        <NavBar title="倾诉" />
        <ChatSkeleton />
      </div>
    );
  const hotlines = data[1].hotlines;

  return (
    <div className="r-page mi-page">
      <NavBar
        title="倾诉"
        right={
          <a className="mi-nav-call" href={`tel:${hotlines[0].phone.replace(/-/g, '')}`}>
            <Phone size={16} /> 援助热线
          </a>
        }
      />
      <div className="r-scroll mi-chat">
        {turns.length === 0 && (
          <div className="mi-bubble ai">
            你好，我在这里。最近有什么让你烦心、睡不好，或者想找人说说的事吗？想到哪说到哪就好。
          </div>
        )}
        {turns.map((t) =>
          t.role === 'user' ? (
            <div key={t.id} className="mi-bubble me">
              {t.text}
            </div>
          ) : (
            <div key={t.id} className={`mi-bubble ai${t.risk === 'high' ? ' high' : ''}`}>
              {t.text}
              {t.risk === 'high' && (
                <button type="button" className="mi-bubble-sos" onClick={() => setSheet(hotlines)}>
                  <Phone size={16} /> 查看援助热线
                </button>
              )}
              <em className="mi-ai">{t.label}</em>
            </div>
          ),
        )}
        {sending && (
          <div className="mi-bubble ai mi-typing" role="status" aria-label="正在回复">
            <i />
            <i />
            <i />
          </div>
        )}
        {suggest && !sending && (
          <Link to={`${BASE}/refer?from=chat`} className="mi-suggest">
            <HeartHandshake size={20} />
            <span>想和专业心理咨询师聊聊？留个电话，咨询师会联系你。</span>
          </Link>
        )}
        <div ref={endRef} />
      </div>
      <form
        className="mi-input"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <textarea
          rows={1}
          value={text}
          maxLength={500}
          placeholder="说说你的感受"
          onChange={(e) => setText(e.target.value)}
          aria-label="输入想说的话"
        />
        <button type="submit" disabled={!text.trim() || sending} aria-label="发送">
          <ArrowUp size={20} strokeWidth={2.6} />
        </button>
      </form>
      {sheet && <SafetySheet hotlines={sheet} source="chat" onClose={() => setSheet(null)} />}
    </div>
  );
}

/** 倾诉记录：右边自己说的一句、左边 AI 白气泡（几行字 + 「AI 生成」小字），交替几轮；底部输入框 */
function ChatSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll mi-chat">
        <div className="mi-bubble me mi-sk-me">
          <SkText widths={['100%']} size={16} />
        </div>
        <div className="mi-bubble ai mi-sk-bubble">
          <SkText widths={['100%', '92%', '48%']} size={16} gap={11} />
          <Sk w={48} h={11} style={{ marginTop: 10 }} />
        </div>
        <div className="mi-bubble me mi-sk-me mi-sk-short">
          <SkText widths={['100%']} size={16} />
        </div>
        <div className="mi-bubble ai mi-sk-bubble">
          <SkText widths={['100%', '96%', '88%', '36%']} size={16} gap={11} />
          <Sk w={48} h={11} style={{ marginTop: 10 }} />
        </div>
      </Skeleton>
      <div className="mi-input">
        <textarea rows={1} disabled placeholder="说说你的感受" aria-label="输入想说的话" />
        <button type="button" disabled aria-label="发送">
          <ArrowUp size={20} strokeWidth={2.6} />
        </button>
      </div>
    </>
  );
}
