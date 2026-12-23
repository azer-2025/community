import { ArrowUp, Sparkles, SquarePen, X } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import './ai.css';

import { Link, useLocation } from 'react-router-dom';
import { download } from '../api/client';
import { type Answer, ask, confirmProposal, type Proposal, type RecordCard } from '../api/propertyAi';

function ReportButtons({ id }: { id: number }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  async function save(fmt: string) {
    setPending(true);
    setError('');
    try {
      await download('/api/property-ai/reports/' + id + '/' + fmt);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="pai-actions">
      {Object.entries({ docx: 'Word', xlsx: 'Excel', pdf: 'PDF' }).map(([fmt, label]) => (
        <button key={fmt} type="button" className="ai-chip" disabled={pending} onClick={() => save(fmt)}>
          导出 {label}
        </button>
      ))}
      {error && <span role="alert">{error}</span>}
    </div>
  );
}
interface Message {
  id: number;
  from: 'ai' | 'me';
  text: string;
  result?: Answer;
  question?: string;
}
function WorkCard({ card, topic }: { card: RecordCard; topic: string }) {
  const [chosen, choose] = useState<Proposal>();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [relation, setRelation] = useState('家属');
  const [title, setTitle] = useState(card.title);
  const [body, setBody] = useState(card.detail);
  const [place, setPlace] = useState('');
  const [time, setTime] = useState('');
  const [capacity, setCapacity] = useState(0);
  const select = (a: Proposal) => {
    choose(a);
    setError('');
    setNote(a.kind === 'reply' ? card.reply : a.kind === 'reject' ? card.reply.slice(0, 200) : '');
  };
  async function run() {
    if (!chosen || busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await confirmProposal(
        chosen.id,
        card.notice
          ? { title, body, place, capacity, start_at: time ? new Date(time).toISOString() : null }
          : { note, relation },
      );
      setDone(response.message + ' · #' + response.target);
      choose(undefined);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <article className="pai-card">
      <strong>{done && card.notice ? title : card.title}</strong>
      <div>{done && card.notice ? body : card.detail}</div>
      {card.images.map((src) => (
        <a key={src} href={src} target="_blank" rel="noreferrer">
          <img src={src} alt="商品原图" />
        </a>
      ))}
      {card.url && (
        <a href={card.url} target="_blank" rel="noreferrer">
          查看政策原文 ↗
        </a>
      )}
      {card.analysis && <div className="pai-advice">{card.analysis}</div>}
      {card.reply && ['complaints', 'support'].includes(topic) && !chosen && !done && (
        <div>回复草稿 · {card.reply}</div>
      )}
      {done ? (
        <b role="status">{done}</b>
      ) : chosen ? (
        <div className="pai-edit">
          <b>确认操作 · {chosen.label}</b>
          {card.notice ? (
            <>
              <label>
                标题
                <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label>
                正文
                <textarea rows={6} value={body} maxLength={3000} onChange={(e) => setBody(e.target.value)} />
              </label>
              {card.notice === 'activity' && (
                <>
                  <label>
                    活动地点
                    <input value={place} maxLength={60} onChange={(e) => setPlace(e.target.value)} />
                  </label>
                  <label>
                    开始时间（本地时间）
                    <input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} />
                  </label>
                  <label>
                    名额，0 表示不限
                    <input
                      type="number"
                      min="0"
                      value={capacity}
                      onChange={(e) => setCapacity(Number(e.target.value))}
                    />
                  </label>
                </>
              )}
              {chosen.kind === 'publish' && <strong>确认后立即对全体居民可见</strong>}
            </>
          ) : (
            <>
              {topic === 'houses' && chosen.kind === 'approve' && (
                <label>
                  新增住户身份，已有台账沿用原身份
                  <select value={relation} onChange={(e) => setRelation(e.target.value)}>
                    {['业主', '家属', '租户'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
              )}
              {['exception', 'resolve', 'follow', 'reject', 'finish', 'reply', 'assign'].includes(chosen.kind) && (
                <label>
                  {topic === 'station'
                    ? '实际处理说明（必填）'
                    : chosen.kind === 'finish'
                      ? '实际办结说明（必填）'
                      : chosen.kind === 'reject'
                        ? '驳回原因（必填）'
                        : chosen.kind === 'assign'
                          ? '派单备注'
                          : '发送前请核实回复内容'}
                  <textarea
                    rows={4}
                    value={note}
                    maxLength={chosen.kind === 'reject' || topic === 'station' ? 200 : 400}
                    onChange={(e) => setNote(e.target.value)}
                  />
                </label>
              )}
            </>
          )}
          {error && <div role="alert">{error}</div>}
          <div className="pai-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => choose(undefined)}>
              取消
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={
                busy ||
                (['exception', 'resolve', 'follow', 'reject', 'finish', 'reply'].includes(chosen.kind) && !note.trim())
              }
              onClick={run}
            >
              {busy ? '处理中…' : '确认' + chosen.label}
            </button>
          </div>
        </div>
      ) : (
        <div className="pai-actions">
          {card.actions.map((a) => (
            <button className="ai-chip" type="button" key={a.id} onClick={() => select(a)}>
              {a.label}
            </button>
          ))}
        </div>
      )}
    </article>
  );
}
/**
 * 右侧 AI 对话框：推送式抽屉，打开时占屏幕一半宽，页面跟着变窄（页面样式按内容区宽度自适应，见 shell.css）。
 * 一直挂着不卸载，关掉再打开对话还在；「新对话」清空。
 */
export default function AiDrawer({
  open,
  onClose,
  suggestions,
}: {
  open: boolean;
  onClose: () => void;
  suggestions: string[];
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [text, setText] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const nextId = useRef(1);

  useEffect(() => {
    if (open) input.current?.focus({ preventScroll: true });
  }, [open]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 有新消息时滚到底，依赖就是消息列表
  useEffect(() => {
    const box = list.current;
    const last = box?.querySelector('.ai-msg:last-child');
    if (box && last) box.scrollTop += last.getBoundingClientRect().top - box.getBoundingClientRect().top - 12;
  }, [messages]);

  const [busy, setBusy] = useState(false);
  const { pathname } = useLocation();
  const send = async (raw: string, offset = 0, prior?: number) => {
    const question = raw.trim();
    if (!question || busy) return;
    const previous = prior ?? messages.at(-1)?.result?.id;
    const id = nextId.current++;
    setBusy(true);
    setMessages((m) => [...m, { id, from: 'me', text: offset ? '查看下一页' : question }]);
    if (!offset) setText('');
    const answerId = nextId.current++;
    try {
      const result = await ask(question, pathname, previous, offset);
      setMessages((m) => [...m, { id: answerId, from: 'ai', text: result.answer, result, question }]);
    } catch (e) {
      setMessages((m) => [...m, { id: answerId, from: 'ai', text: (e as Error).message }]);
    } finally {
      setBusy(false);
    }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send(text);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 输入法选字时的回车不算发送
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(text);
    }
  };

  return (
    <aside
      id="ai-drawer"
      className={`ai-drawer${open ? ' open' : ''}`}
      aria-label="AI 助手"
      inert={!open}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
    >
      <div className="ai-panel">
        <header className="ai-head">
          <span className="ai-mark sm" aria-hidden>
            <Sparkles size={14} />
          </span>
          <strong>AI 助手</strong>
          <button className="ai-chip" type="button" disabled={busy} onClick={() => send('今日工作简报')}>
            今日简报
          </button>
          <span className="grow" />
          <button
            className="icon-btn"
            title="新对话"
            aria-label="新对话"
            disabled={!messages.length || busy}
            onClick={() => setMessages([])}
          >
            <SquarePen size={16} />
          </button>
          <button className="icon-btn" title="关闭（Esc）" aria-label="关闭 AI 助手" onClick={onClose}>
            <X size={18} />
          </button>
        </header>

        <div className="ai-body" ref={list}>
          {messages.length ? (
            <div className="ai-msgs" aria-live="polite">
              {messages.map((m) => (
                <div key={m.id} className={`ai-msg ${m.from}`}>
                  {m.from === 'ai' && (
                    <span className="ai-mark sm" aria-hidden>
                      <Sparkles size={13} />
                    </span>
                  )}
                  <div className="pai-response">
                    {m.result && (
                      <div className="pai-meta">
                        {m.result.title}
                        {m.result.model ? ' · DeepSeek' : ' · 本地查询'}{' '}
                        {m.result.topic !== 'notices' &&
                          !['general', 'brief', 'billing'].includes(m.result.topic) &&
                          ' · 匹配 ' + m.result.total + ' 条'}{' '}
                        {m.result.path && (
                          <Link to={m.result.path} onClick={onClose}>
                            打开业务页 ↗
                          </Link>
                        )}
                      </div>
                    )}
                    {m.result && <small className="pai-scope">{m.result.scope}</small>}
                    <p>{m.text}</p>
                    {m.result?.cards.map((c) => (
                      <WorkCard key={c.actions[0]?.id ?? c.title} card={c} topic={m.result?.topic ?? ''} />
                    ))}
                    {m.result?.exportable && <ReportButtons id={m.result.id} />}
                    {m.result && m.result.next_offset !== null && (
                      <button
                        className="ai-chip"
                        type="button"
                        disabled={busy}
                        onClick={() => send(m.question ?? '', m.result?.next_offset ?? 0, m.result?.id)}
                      >
                        下一页
                      </button>
                    )}
                  </div>
                </div>
              ))}
              {busy && (
                <div role="status" className="pai-meta">
                  正在查询业务记录并整理建议…
                </div>
              )}
            </div>
          ) : (
            <div className="ai-welcome">
              <span className="ai-mark lg" aria-hidden>
                <Sparkles size={30} strokeWidth={1.8} />
              </span>
              <h2>今天有什么要处理？</h2>
              {suggestions.length > 0 && (
                <div className="ai-suggest">
                  <span>可以这样问</span>
                  {suggestions.map((s) => (
                    <button key={s} className="ai-chip" onClick={() => send(s)}>
                      {s}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        <form className="ai-compose" onSubmit={submit}>
          <textarea
            ref={input}
            rows={1}
            maxLength={800}
            value={text}
            placeholder="输入问题，可用 #编号 指定记录，Enter 发送"
            aria-label="给 AI 助手发消息"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
          />
          <div className="ai-compose-bar">
            <span>勿输入个人信息或密钥 · 操作需确认</span>
            <button type="submit" className="ai-send" disabled={!text.trim() || busy} aria-label="发送">
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          </div>
        </form>
      </div>
    </aside>
  );
}
