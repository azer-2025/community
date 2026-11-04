import { Bot, Send, Zap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { Handoff } from '../../api/handoffs';
import { Badge, Empty, Loading, PageHead, Segmented, useLoad, useToast } from '../../components';
import { ago, fmtClock, since } from '../../format';
import { useSession } from '../../session';
import './handoffs.css';

export default function Handoffs() {
  const { me } = useSession();
  const toast = useToast();
  const [scope, setScope] = useState<'open' | 'closed'>('open');
  const [list, reload] = useLoad(() => api<Handoff[]>(`/api/handoffs?scope=${scope}`), [scope]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [dev, setDev] = useState(false);

  useEffect(() => {
    api<{ dev_mode: boolean }>('/api/health').then((h) => setDev(h.dev_mode));
  }, []);
  useEffect(() => {
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [reload]);
  // 没选中会话时默认打开第一条；已选中的会话不因列表还没刷新到它而被换掉
  useEffect(() => {
    if (list && activeId === null) setActiveId(list[0]?.id ?? null);
  }, [list, activeId]);
  const changeScope = (s: 'open' | 'closed') => {
    setScope(s);
    setActiveId(null);
  };

  const simulate = async () => {
    const h = await api<Handoff>('/api/dev/handoff', { method: 'POST' });
    toast('已模拟一个转人工会话');
    setScope('open');
    setActiveId(h.id);
    reload();
  };

  return (
    <div className="page page-fill">
      <PageHead
        title="人工坐席"
        sub="智能体答不了或居民要求人工时转到这里；接入后能看到之前与智能体的完整对话"
        actions={
          dev && (
            <button className="btn" onClick={simulate}>
              <Zap size={15} />
              模拟转人工
            </button>
          )
        }
      />
      <div className="chat-shell card">
        <aside className="chat-list">
          <div className="chat-list-head">
            <Segmented
              value={scope}
              onChange={changeScope}
              options={[
                { value: 'open', label: '进行中' },
                { value: 'closed', label: '已结束' },
              ]}
            />
          </div>
          {!list ? (
            <Loading />
          ) : list.length === 0 ? (
            <Empty>{scope === 'open' ? '暂无待处理会话' : '暂无记录'}</Empty>
          ) : (
            <ul>
              {list.map((h) => (
                <li key={h.id}>
                  <button type="button" className={h.id === activeId ? 'on' : ''} onClick={() => setActiveId(h.id)}>
                    <span className="cl-top">
                      <strong>{h.resident.name}</strong>
                      {h.status === 'waiting' ? (
                        <Badge tone="red" dot>
                          待接入
                        </Badge>
                      ) : h.status === 'active' ? (
                        <Badge tone="green" dot>
                          {h.staff === me.name ? '我' : h.staff}
                        </Badge>
                      ) : (
                        <Badge>已结束</Badge>
                      )}
                    </span>
                    <span className="cl-reason">{h.reason}</span>
                    <span className="cl-last">{h.last_message}</span>
                    <span className="cl-time">
                      {h.status === 'waiting' ? `已等待 ${since(h.created_at) || '不到 1 分钟'}` : ago(h.last_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
        {activeId ? (
          <ChatPane key={activeId} id={activeId} onChanged={reload} />
        ) : (
          <div className="chat-empty">选择左侧会话</div>
        )}
      </div>
    </div>
  );
}

function ChatPane({ id, onChanged }: { id: number; onChanged: () => void }) {
  const { me } = useSession();
  const toast = useToast();
  const [h, setH] = useState<Handoff>();
  const [text, setText] = useState('');
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    const load = () => api<Handoff>(`/api/handoffs/${id}`).then((d) => alive && setH(d));
    load();
    const t = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 消息条数变化时滚到底，依赖是触发条件而非读取的值
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' });
  }, [h?.messages?.length]);

  const act = async (path: string, json?: unknown) => {
    try {
      setH(await api<Handoff>(`/api/handoffs/${id}/${path}`, { method: 'POST', json }));
      onChanged();
      return true;
    } catch (e) {
      toast((e as Error).message, 'err');
      return false;
    }
  };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (text.trim() && (await act('messages', { text: text.trim() }))) setText('');
  };

  if (!h)
    return (
      <div className="chat-pane">
        <Loading />
      </div>
    );
  const mine = h.status === 'active' && h.staff === me.name;
  return (
    <section className="chat-pane">
      <header className="chat-head">
        <div>
          <strong>{h.resident.name}</strong>
          <span>
            {h.resident.house} · {h.resident.relation} · {h.resident.phone}
          </span>
        </div>
        <span className="grow" />
        {h.status === 'waiting' && (
          <button className="btn primary" onClick={() => act('claim')}>
            接入会话
          </button>
        )}
        {h.status === 'active' && (
          <button className="btn" onClick={() => act('close')}>
            结束会话
          </button>
        )}
      </header>
      <div className="chat-body">
        {h.messages!.map((m) =>
          m.sender === 'system' ? (
            <div key={m.id} className="msg-sys">
              {m.text} · {fmtClock(m.at)}
            </div>
          ) : (
            <div key={m.id} className={`msg ${m.sender}`}>
              {m.sender === 'ai' && (
                <span className="msg-who">
                  <Bot size={12} /> 智能体
                </span>
              )}
              {m.sender === 'staff' && <span className="msg-who">物业客服</span>}
              <div className="bubble">{m.text}</div>
              <span className="msg-time">{fmtClock(m.at)}</span>
            </div>
          ),
        )}
        <div ref={bottom} />
      </div>
      <form className="chat-input" onSubmit={send}>
        <input
          className="input"
          disabled={!mine}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={
            h.status === 'waiting'
              ? '先接入会话再回复'
              : h.status === 'closed'
                ? '会话已结束'
                : mine
                  ? '输入回复，回车发送'
                  : `${h.staff} 正在处理`
          }
        />
        <button className="btn primary" disabled={!mine || !text.trim()}>
          <Send size={15} />
          发送
        </button>
      </form>
    </section>
  );
}
