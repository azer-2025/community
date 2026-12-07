import { useCallback, useState } from 'react';
import { useParams } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { type ItemMessage, itemMessages, sendItemMessage } from '../v5api';
import '../v5.css';

/** 闲置私信（D-251）：和卖家聊，不显示手机号 */
export default function ItemChat() {
  const { id } = useParams();
  const itemId = Number(id);
  const load = useCallback(() => itemMessages(itemId), [itemId]);
  const [data, reload, error] = useLoad<ItemMessage[]>(load);
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function send() {
    const body = text.trim();
    if (!body) return;
    setBusy(true);
    setMsg('');
    try {
      await sendItemMessage(itemId, body);
      setText('');
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <NavBar title="和卖家聊聊" />
      <div className="v5-page">
        {error && <div className="v5-card v5-muted">没取到：{error}</div>}
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        {!data && !error && <div className="v5-card v5-muted">正在加载…</div>}
        {data?.length === 0 && <div className="v5-card v5-muted">还没聊过，打个招呼吧</div>}
        {data?.map((m: ItemMessage) => (
          <div
            key={m.id}
            style={{ display: 'flex', justifyContent: m.from_me ? 'flex-end' : 'flex-start', margin: '6px 0' }}
          >
            <div
              style={{
                maxWidth: '78%',
                padding: '10px 12px',
                borderRadius: 14,
                fontSize: 15,
                background: m.from_me ? 'var(--brand)' : '#fff',
                color: m.from_me ? '#fff' : 'var(--label)',
                boxShadow: '0 1px 3px rgba(0,0,0,.05)',
              }}
            >
              {m.body}
            </div>
          </div>
        ))}
        <div className="v5-row" style={{ marginTop: 12, gap: 8 }}>
          <input
            className="v5-input"
            placeholder="说点什么，别留手机号"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="button" className="v5-btn" disabled={busy} onClick={send}>
            发送
          </button>
        </div>
      </div>
    </>
  );
}
