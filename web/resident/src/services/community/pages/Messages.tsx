import { useCallback, useState } from 'react';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { listMessages, type Message, readMessage } from '../v5api';
import '../v5.css';

/** 消息中心（D-250）：报名成功这类站内信都落在这里 */
export default function Messages() {
  const load = useCallback(() => listMessages(), []);
  const [data, reload, error] = useLoad(load);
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
