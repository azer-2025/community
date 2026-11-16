import { ChevronDown, PartyPopper, SendHorizontal, Shapes, ThumbsUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useToast } from '../../../components';
import { chat, getQuestion, markMastered, type StudyQ, similar, type Turn } from '../api';
import { isLocked, TimeLeft, useClock } from '../clock';

const QUICK = ['我不会', '给我一点提示', '我算出来了：', '这一步没看懂'];

/**
 * 讲题对话（B3-49）：成长伙伴先开口，一步一步提问引导，不给答案（B3-50 由后端检查）。
 * 孩子自己说出了正确结果就庆祝一下，可以「举一反三」再练几道同类题（B4-43）。
 */
export default function Chat() {
  const { id } = useParams();
  const qid = Number(id);
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useClock();
  const [q, setQ] = useState<StudyQ | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [thinking, setThinking] = useState(false);
  const [solved, setSolved] = useState(false);
  const [open, setOpen] = useState(true);
  const [more, setMore] = useState<StudyQ[] | null>(null);
  const [making, setMaking] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const started = useRef(0);

  const send = async (said: string) => {
    setThinking(true);
    if (said) setTurns((t) => [...t, { id: -Date.now(), role: 'child', content: said, at: '' }]);
    try {
      const r = await chat(qid, said);
      setTurns((t) => [...t.filter((x) => x.id > 0), ...r.turns]);
      if (r.solved && !solved) setSolved(true);
      setText('');
    } catch (e) {
      setTurns((t) => t.filter((x) => x.id > 0));
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
      if (said) setText(said);
    } finally {
      setThinking(false);
    }
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在打开这道题时拉一次；没讲过的题让成长伙伴先开口
  useEffect(() => {
    setMore(null);
    getQuestion(qid).then(
      (data) => {
        setQ(data);
        setTurns(data.turns ?? []);
        setSolved(data.solved);
        setOpen(!data.turns?.length);
        if (!data.turns?.length && started.current !== qid) {
          started.current = qid;
          send('');
        }
      },
      (e: Error) => setError(e.message),
    );
  }, [qid]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 对话、思考中、庆祝、同类题有变化时滚到最下面
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [turns, thinking, solved, more]);

  if (error) return <ErrorState message={error} />;
  if (!q) return <ChatSkeleton />;

  const makeMore = async () => {
    setMaking(true);
    try {
      setMore(await similar(qid));
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
    } finally {
      setMaking(false);
    }
  };
  const mastered = async () => {
    try {
      await markMastered(qid);
      setSolved(true);
      toast('记下啦，错题本里这道题算讲会了');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };

  return (
    <div className="r-page st-chat">
      <NavBar title={q.knowledge || '一起想一想'} right={<TimeLeft />} />
      <div className="r-scroll" ref={scroller}>
        <button type="button" className={`st-qcard ${open ? 'open' : ''}`} onClick={() => setOpen(!open)}>
          <span className="st-qcard-tag">{q.source === 'similar' ? '同类题' : '这道题'}</span>
          <span className="st-qcard-text">
            {q.figure && <em>图上有：{q.figure}</em>}
            {q.question}
          </span>
          <ChevronDown size={18} className="st-qcard-arrow" />
        </button>

        <div className="st-bubbles">
          {turns.map((t) => (
            <div key={t.id} className={`st-bubble ${t.role} ${t.id < 0 ? 'sending' : ''}`}>
              {t.role === 'buddy' && <span className="st-buddy-face" aria-hidden="true" />}
              <p>{t.content}</p>
            </div>
          ))}
          {thinking && (
            <div className="st-bubble buddy">
              <span className="st-buddy-face" aria-hidden="true" />
              <p className="st-dots" role="status" aria-label="成长伙伴在想">
                <i />
                <i />
                <i />
              </p>
            </div>
          )}
        </div>

        {solved && (
          <div className="r-card st-solved st-rise">
            <PartyPopper size={28} />
            <strong>这道题你自己做出来了！</strong>
            <p>趁热打铁，再练几道同类题吧。</p>
            {!more && (
              <Button block onClick={makeMore} loading={making}>
                <Shapes size={18} />
                举一反三
              </Button>
            )}
          </div>
        )}

        {more && (
          <div className="st-more st-rise">
            <h3 className="r-sec-title">挑一道同类题练练</h3>
            {more.map((m, i) => (
              <button
                type="button"
                key={m.id}
                className="r-card st-more-item"
                style={{ animationDelay: `${i * 70}ms` }}
                onClick={() => navigate(`/s/study/q/${m.id}`)}
              >
                <span>{i + 1}</span>
                {m.question}
              </button>
            ))}
          </div>
        )}

        {!solved && turns.length > 2 && (
          <div className="st-side-actions">
            <button type="button" onClick={mastered}>
              <ThumbsUp size={15} />
              我会了
            </button>
            <button type="button" onClick={makeMore} disabled={making}>
              <Shapes size={15} />
              {making ? '正在出题…' : '换几道同类题'}
            </button>
          </div>
        )}
      </div>

      <div className="st-inputbar">
        <div className="st-quick">
          {QUICK.map((w) => (
            <button type="button" key={w} disabled={thinking} onClick={() => (w.endsWith('：') ? setText(w) : send(w))}>
              {w}
            </button>
          ))}
        </div>
        <div className="st-compose">
          <input
            className="st-input"
            placeholder="说说你是怎么想的…"
            aria-label="说点什么"
            maxLength={200}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && text.trim() && !thinking) send(text.trim());
            }}
          />
          <button
            type="button"
            className="st-send"
            aria-label="发送"
            disabled={!text.trim() || thinking}
            onClick={() => send(text.trim())}
          >
            <SendHorizontal size={20} />
          </button>
        </div>
      </div>
    </div>
  );
}

/** 讲题对话的骨架：收起的题目卡（一行）、孩子和成长伙伴一来一回的气泡，底下的快捷说法和输入框照常显示（还不能点）。 */
function ChatSkeleton() {
  return (
    <div className="r-page st-chat">
      <NavBar title="一起想一想" right={<TimeLeft />} />
      <Skeleton className="r-scroll">
        <div className="st-qcard st-sk-qcard">
          <Sk w={52} h={22} className="st-sk-white" />
          <Sk w="70%" h={17} className="st-sk-white" style={{ marginTop: 3 }} />
        </div>
        <div className="st-bubbles">
          <div className="st-bubble child">
            <Sk w="44%" h={48} r="18px 18px 6px 18px" className="st-sk-blue" />
          </div>
          <div className="st-bubble buddy">
            <Sk w={32} h={32} className="st-sk-buddy" />
            <Sk w="68%" h={77} r="18px 18px 18px 6px" className="st-sk-card" />
          </div>
          <div className="st-bubble child">
            <Sk w="22%" h={48} r="18px 18px 6px 18px" className="st-sk-blue" />
          </div>
          <div className="st-bubble buddy">
            <Sk w={32} h={32} className="st-sk-buddy" />
            <Sk w="68%" h={106} r="18px 18px 18px 6px" className="st-sk-card" />
          </div>
        </div>
      </Skeleton>
      <div className="st-inputbar">
        <div className="st-quick">
          {QUICK.map((w) => (
            <button type="button" key={w} disabled>
              {w}
            </button>
          ))}
        </div>
        <div className="st-compose">
          <input className="st-input" placeholder="说说你是怎么想的…" aria-label="说点什么" disabled />
          <button type="button" className="st-send" aria-label="发送" disabled>
            <SendHorizontal size={20} />
          </button>
        </div>
      </div>
    </div>
  );
}
