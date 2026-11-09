import { ArrowUp, Sparkles, SquarePen, X } from 'lucide-react';
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import './ai.css';

interface Message {
  id: number;
  from: 'me' | 'ai';
  text: string;
}

/** 后端接好之前的固定回复（D-209）：先把对话框做出来，模型和能查的数据定了再接接口 */
const NOT_READY = 'AI 助手还在接入中，暂时回答不了。接好后可以在这里直接问工单、告警、住户这些后台数据。';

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
    list.current?.scrollTo({ top: list.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const send = (raw: string) => {
    const q = raw.trim();
    if (!q) return;
    const id = nextId.current;
    nextId.current += 2;
    setMessages((m) => [...m, { id, from: 'me', text: q }, { id: id + 1, from: 'ai', text: NOT_READY }]);
    setText('');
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
          <span className="ai-tag">接入中</span>
          <span className="grow" />
          <button
            className="icon-btn"
            title="新对话"
            aria-label="新对话"
            disabled={!messages.length}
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
                  <p>{m.text}</p>
                </div>
              ))}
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
            value={text}
            placeholder="问点什么，Enter 发送，Shift + Enter 换行"
            aria-label="给 AI 助手发消息"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
          />
          <div className="ai-compose-bar">
            <span>AI 的回答仅供参考，办事以系统记录为准</span>
            <button type="submit" className="ai-send" disabled={!text.trim()} aria-label="发送">
              <ArrowUp size={16} strokeWidth={2.4} />
            </button>
          </div>
        </form>
      </div>
    </aside>
  );
}
