import { Send } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, useToast } from '../../../components';
import { getThread, moveHelp, sendMessage, type Thread as ThreadT } from '../api';
import { ROOT } from '../Hub';
import { Avatar } from '../ui';

const POLL_MS = 5000;
const STATUS_TONE: Record<string, string> = { open: 'blue', taken: 'orange', solved: 'green', closed: 'gray' };

/** 需求私信：发需求的人和来接的人两个人看得到，手机号谁都看不到。开着的时候每 5 秒看一次有没有新消息。 */
export default function Thread() {
  const id = Number(useParams().id);
  const [t, setT] = useState<ThreadT>();
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const toast = useToast();
  const nav = useNavigate();

  useEffect(() => {
    let alive = true;
    const pull = () =>
      getThread(id).then(
        (x) => alive && setT(x),
        (e: Error) => alive && setError(e.message),
      );
    pull();
    const timer = window.setInterval(pull, POLL_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [id]);
  const n = t?.messages.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 消息条数变了滚到最底
  useEffect(() => end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), [n]);

  if (error && !t)
    return (
      <div className="r-page">
        <NavBar title="私信" />
        <ErrorState message={error} />
      </div>
    );
  if (!t) return <ThreadSkeleton />;

  const send = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      setT(await sendMessage(id, text.trim()));
      setText('');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
    setBusy(false);
  };
  const choose = async () => {
    try {
      await moveHelp(t.post.id, 'taken', { offer_id: t.id });
      setT(await getThread(id));
      toast(`就请 ${t.other.nickname} 来接了`);
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page cm-thread">
      <NavBar title={t.other.nickname} />
      <div className="cm-thread-post">
        <button type="button" onClick={() => nav(`${ROOT}/post/${t.post.id}`)}>
          <span key={t.post.status} className={`cm-status t-${STATUS_TONE[t.post.status]}`}>
            {t.post.status === 'open' && <i />}
            {t.post.status_name}
          </span>
          <b>{t.post.title}</b>
        </button>
        {t.me_is_asker && t.post.status === 'open' && !t.chosen && (
          <button type="button" className="cm-choose" onClick={choose}>
            就选 TA
          </button>
        )}
        {t.chosen && <em key="chosen">{t.me_is_asker ? '已选 TA 来接' : '发需求的人选了你'}</em>}
      </div>
      <div className="r-scroll cm-msgs">
        <p className="cm-msgs-tip">只有你们两个人看得到，双方都看不到手机号。见面交接注意安全。</p>
        {t.messages.length === 0 && <p className="cm-msgs-tip">{t.me_is_asker ? '' : '先打个招呼，说说你能怎么帮'}</p>}
        {t.messages.map((m) => (
          <div key={m.id} className={`cm-msg${m.mine ? ' mine' : ''}`}>
            {!m.mine && <Avatar person={t.other} size={32} />}
            <p>{m.body}</p>
          </div>
        ))}
        <div ref={end} />
      </div>
      <footer className="cm-dbar">
        <label className="cm-say">
          <input
            value={text}
            maxLength={300}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && send()}
            placeholder="发消息…"
            enterKeyHint="send"
          />
          {text.trim() && (
            <button onClick={send} disabled={busy} aria-label="发送">
              <Send size={18} />
            </button>
          )}
        </label>
      </footer>
    </div>
  );
}

/** 私信的骨架：顶上需求那一条（状态胶囊 + 标题）、安全提示、一来一回四个气泡（对方带头像在左，自己在右），底下输入框照常 */
function ThreadSkeleton() {
  const bubbles: [boolean, number, number][] = [
    [false, 196, 58],
    [true, 228, 58],
    [false, 210, 58],
    [true, 112, 38],
  ];
  return (
    <div className="r-page cm-thread">
      <NavBar title="私信" />
      <Skeleton>
        <div className="cm-thread-post">
          <span className="cm-thread-sk">
            <Sk w={52} h={22} r={11} />
            <Sk w="58%" h={14} />
          </span>
        </div>
      </Skeleton>
      <Skeleton className="r-scroll cm-msgs">
        <p className="cm-msgs-tip">只有你们两个人看得到，双方都看不到手机号。见面交接注意安全。</p>
        {bubbles.map(([mine, w, h], i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位气泡
          <div key={i} className={`cm-msg${mine ? ' mine' : ''}`}>
            {!mine && <Sk w={32} h={32} />}
            <Sk w={w} h={h} r={mine ? '18px 18px 6px 18px' : '18px 18px 18px 6px'} />
          </div>
        ))}
      </Skeleton>
      <footer className="cm-dbar">
        <label className="cm-say">
          <input disabled placeholder="发消息…" />
        </label>
      </footer>
    </div>
  );
}
