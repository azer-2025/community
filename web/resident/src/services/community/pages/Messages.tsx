// biome-ignore-all lint/a11y/noStaticElementInteractions: 会话整行可点，与原型一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 触屏场景无键盘导航
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { type ChatThread, listInbox, listMessages, type Message, readMessage } from '../v5api';
import '../v5.css';

/** 消息中心（D-250）：报名成功这类站内信都落在这里 */
export default function Messages() {
  const nav = useNavigate();
  const load = useCallback(() => listMessages(), []);
  const [data, reload, error] = useLoad(load);
  const loadChats = useCallback(() => listInbox(), []);
  const [inbox] = useLoad(loadChats);
  const [msg, setMsg] = useState('');

  async function mark(id: number) {
    setMsg('');
    try {
      await readMessage(id);
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <>
      <NavBar title="消息" />
      <div className="v5-page">
        <div className="v5-h">
          我的消息 <small>{data ? `未读 ${data.unread} 条` : ''}</small>
        </div>
        {error && <div className="v5-card v5-muted">没取到：{error}</div>}
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        {inbox?.chats.map((t: ChatThread) => (
          <div
            className="v5-card"
            key={`${t.kind}-${t.thread_id}`}
            onClick={() =>
              nav(
                t.kind === 'item'
                  ? `/s/community/items/${t.thread_id}/chat`
                  : `/s/community/talents/orders/${t.thread_id}/chat`,
              )
            }
          >
            <div className="v5-row">
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 600 }}>
                  {t.kind === 'item' ? '🛍️ ' : '🛠️ '}
                  {t.title}
                </div>
                <div className="v5-muted" style={{ marginTop: 4 }}>
                  {t.from_name}：{t.preview}
                </div>
              </div>
              {t.unread > 0 && <span className="v5-badge">{t.unread}</span>}
            </div>
          </div>
        ))}
        {!data && !error && <div className="v5-card v5-muted">正在加载…</div>}
        {data?.items.length === 0 && <div className="v5-card v5-muted">还没有消息</div>}
        {data?.items.map((m: Message) => (
          <div className="v5-card" key={m.id} style={{ opacity: m.read ? 0.6 : 1 }}>
            <div className="v5-row">
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 16, fontWeight: 600 }}>{m.title}</div>
                <div className="v5-muted" style={{ marginTop: 4 }}>
                  {m.body}
                </div>
                <div className="v5-muted" style={{ marginTop: 4 }}>
                  {m.at.slice(5, 16).replace('T', ' ')}
                </div>
              </div>
              {!m.read && (
                <button type="button" className="v5-btn ghost" onClick={() => mark(m.id)}>
                  已读
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
