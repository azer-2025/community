import { History, MessageSquarePlus, RotateCcw, Send, Sparkles, Trash2, X } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useToast } from '../../../components';
import {
  type Conversation,
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  type Message,
  sendMessage,
} from '../api';

type LocalMessage = Message | { id: string; role: 'user'; content: string; created_at: string };

const PROMPTS = ['帮我把这件事理清楚', '给我一个简单的周末家庭计划', '这个说法怎么表达更礼貌'];

export default function ChatPage() {
  const [params, setParams] = useSearchParams();
  const selected = Number(params.get('c')) || 0;
  return <Chat selected={selected} open={(id) => setParams(id ? { c: String(id) } : {})} />;
}

function Chat({ selected, open }: { selected: number; open: (id: number) => void }) {
  const [conversations, setConversations] = useState<Conversation[]>();
  const [messages, setMessages] = useState<LocalMessage[]>([]);
  const [listError, setListError] = useState('');
  const [conversationError, setConversationError] = useState('');
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [draft, setDraft] = useState('');
  const [failed, setFailed] = useState('');
  const [showSessions, setShowSessions] = useState(false);
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const selectedRef = useRef(selected);

  useEffect(() => {
    selectedRef.current = selected;
  }, [selected]);

  const loadList = () => {
    setListError('');
    listConversations().then(
      ({ items }) => {
        setConversations(items);
        if (!selected && items[0]) open(items[0].id);
      },
      (e: unknown) => setListError(e instanceof Error ? e.message : String(e)),
    );
  };

  useEffect(loadList, [open, selected]);
  useEffect(() => {
    if (!selected) {
      setMessages([]);
      return;
    }
    let active = true;
    setLoading(true);
    setConversationError('');
    setFailed('');
    getConversation(selected).then(
      (data) => {
        if (!active) return;
        setMessages(data.messages);
        setLoading(false);
        setConversations((old) => upsert(old, data.conversation));
      },
      (e: unknown) => {
        if (!active) return;
        setLoading(false);
        setConversationError(e instanceof Error ? e.message : String(e));
      },
    );
    return () => {
      active = false;
    };
  }, [selected]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, []);

  const newConversation = async () => {
    try {
      const row = await createConversation();
      setConversations((old) => upsert(old, row));
      setShowSessions(false);
      open(row.id);
    } catch (e) {
      toast(e instanceof Error ? e.message : '新建会话失败', 'err');
    }
  };

  const ask = async (text: string, retry = false) => {
    const content = text.trim();
    if (!content || sending) return;
    let id = selected;
    setFailed('');
    setDraft('');
    try {
      if (!id) {
        const row = await createConversation();
        setConversations((old) => upsert(old, row));
        open(row.id);
        id = row.id;
      }
      if (!retry) {
        setMessages((old) => [
          ...old,
          { id: `local-${Date.now()}`, role: 'user', content, created_at: new Date().toISOString() },
        ]);
      }
      setSending(true);
      const result = await sendMessage(id, content);
      if (selectedRef.current === id) {
        setMessages((old) => [
          ...old.filter((m) => m.role !== 'user' || m.content !== content),
          result.user,
          result.assistant,
        ]);
      }
      setConversations((old) => upsert(old, result.conversation));
    } catch (e) {
      setFailed(content);
      toast(e instanceof Error ? e.message : 'AI 没有回复，请重试', 'err');
    } finally {
      setSending(false);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    ask(draft);
  };

  const remove = async (conversation: Conversation) => {
    if (!window.confirm(`删除会话「${conversation.title}」？`)) return;
    try {
      await deleteConversation(conversation.id);
      const remaining = (conversations ?? []).filter((row) => row.id !== conversation.id);
      setConversations(remaining);
      setShowSessions(false);
      if (conversation.id === selected) open(remaining[0]?.id ?? 0);
    } catch (e) {
      toast(e instanceof Error ? e.message : '删除会话失败', 'err');
    }
  };

  const current = conversations?.find((row) => row.id === selected);
  if (listError) {
    return (
      <div className="r-page ai-page">
        <NavBar title="AI会话" />
        <ErrorState message={listError} onRetry={loadList} />
      </div>
    );
  }

  return (
    <div className="r-page ai-page">
      <NavBar
        title={current?.title === '新会话' ? 'AI会话' : current?.title || 'AI会话'}
        right={
          <button className="ai-nav-btn" type="button" aria-label="会话记录" onClick={() => setShowSessions(true)}>
            <History size={21} />
          </button>
        }
      />
      <div className="r-scroll ai-scroll" ref={scroller}>
        {loading ? (
          <ChatSkeleton />
        ) : conversationError ? (
          <ErrorState message={conversationError} onRetry={() => open(selected)} />
        ) : messages.length ? (
          <div className="ai-messages">
            {messages.map((message) => (
              <MessageBubble key={message.id} message={message} />
            ))}
            {sending && (
              <div className="ai-ai ai-typing" role="status" aria-label="AI正在回复">
                <i />
                <i />
                <i />
              </div>
            )}
            {failed && (
              <div className="ai-failed" role="alert">
                <span>这次没有收到回复</span>
                <Button kind="ghost" onClick={() => ask(failed, true)}>
                  <RotateCcw size={17} />
                  重试
                </Button>
              </div>
            )}
          </div>
        ) : (
          <Welcome onPick={(text) => ask(text)} onNew={newConversation} />
        )}
      </div>
      <form className="ai-composer" onSubmit={submit}>
        <textarea
          aria-label="消息"
          rows={1}
          maxLength={2000}
          value={draft}
          placeholder="输入你的问题"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault();
              ask(draft);
            }
          }}
        />
        <button type="submit" className="ai-send" aria-label="发送" disabled={!draft.trim() || sending}>
          <Send size={20} />
        </button>
      </form>

      {showSessions && (
        <div className="ai-sheet-backdrop">
          <section className="ai-sessions-sheet" aria-label="会话记录">
            <header>
              <h2>会话记录</h2>
              <button type="button" aria-label="关闭会话记录" onClick={() => setShowSessions(false)}>
                <X size={21} />
              </button>
            </header>
            <Button block onClick={newConversation}>
              <MessageSquarePlus size={19} />
              新建会话
            </Button>
            <div className="ai-session-list">
              {(conversations ?? []).map((row) => (
                <div key={row.id} className={row.id === selected ? 'ai-session on' : 'ai-session'}>
                  <button
                    type="button"
                    className="ai-session-open"
                    onClick={() => {
                      setShowSessions(false);
                      open(row.id);
                    }}
                  >
                    <b>{row.title}</b>
                    <small>{formatTime(row.updated_at)}</small>
                  </button>
                  <button type="button" aria-label={`删除会话 ${row.title}`} onClick={() => remove(row)}>
                    <Trash2 size={17} />
                  </button>
                </div>
              ))}
              {conversations?.length === 0 && <p className="ai-empty-list">还没有会话</p>}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function Welcome({ onPick, onNew }: { onPick: (text: string) => void; onNew: () => void }) {
  return (
    <section className="ai-welcome">
      <span className="ai-welcome-icon">
        <Sparkles size={30} />
      </span>
      <h2>今天想聊点什么？</h2>
      <p>可以一起梳理问题、写一段话，或做个简单计划。</p>
      <Button onClick={onNew}>
        <MessageSquarePlus size={19} />
        新建会话
      </Button>
      <div className="ai-prompts">
        {PROMPTS.map((text) => (
          <button key={text} type="button" onClick={() => onPick(text)}>
            {text}
          </button>
        ))}
      </div>
    </section>
  );
}

function MessageBubble({ message }: { message: LocalMessage }) {
  const mine = message.role === 'user';
  return (
    <article className={mine ? 'ai-user' : 'ai-ai'}>
      {!mine && <span className="ai-avatar">AI</span>}
      <div>{message.content}</div>
    </article>
  );
}

function ChatSkeleton() {
  return (
    <Skeleton className="ai-messages">
      <div className="ai-ai">
        <Sk w={34} h={34} r="50%" />
        <Sk w="72%" h={60} r={16} />
      </div>
      <div className="ai-user">
        <Sk w="58%" h={48} r={16} />
      </div>
    </Skeleton>
  );
}

function upsert(items: Conversation[] | undefined, row: Conversation) {
  return [row, ...(items ?? []).filter((item) => item.id !== row.id)].sort((a, b) =>
    b.updated_at.localeCompare(a.updated_at),
  );
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleString('zh-CN', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'Asia/Shanghai',
  });
}
