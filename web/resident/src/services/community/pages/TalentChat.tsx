// biome-ignore-all lint/a11y/noStaticElementInteractions: 对话气泡区域不承载交互
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { sendTalentOrderMessage, type TalentMessage, talentOrderMessages } from '../v5api';
import '../v5.css';
import '../sq-home.css';

/** 达人预约聊天（D-289）：下单人和达人一对一，4 秒轮询保证近实时 */
export default function TalentChat() {
  const nav = useNavigate();
  const { id } = useParams();
  const orderId = Number(id);
  const [rows, setRows] = useState<TalentMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!orderId) return;
    let alive = true;
    const pull = () => {
      talentOrderMessages(orderId).then(
        (list) => alive && setRows(list),
        (e) => alive && setErr(e instanceof Error ? e.message : String(e)),
      );
    };
    pull();
    const timer = window.setInterval(pull, 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [orderId]);

  async function send() {
    if (!draft.trim()) return;
    try {
      await sendTalentOrderMessage(orderId, draft.trim());
      setDraft('');
      setRows(await talentOrderMessages(orderId));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="sqx detail">
      <div className="detail-top">
        <button type="button" className="circle-icon-btn dark" onClick={() => nav(-1)}>
          ‹
        </button>
        <div className="detail-tab-single">预约沟通</div>
        <button type="button" className="circle-icon-btn dark" onClick={() => nav('/demo/community')}>
          ⌂
        </button>
      </div>

      <div className="msg-panel">
        <div className="msg-tip">{err || '和对方确认上门时间与地址 · 不显示手机号'}</div>
        <div className="msg-list">
          {rows.length === 0 && <div className="empty">还没聊过，先打个招呼</div>}
          {rows.map((m) => (
            <div key={m.id} className={m.from_me ? 'msg-row mine' : 'msg-row'}>
              <div className="msg-bubble">{m.body}</div>
              <div className="msg-at">{m.at.slice(5, 16).replace('T', ' ')}</div>
            </div>
          ))}
        </div>
        <div className="msg-input">
          <input
            value={draft}
            onChange={(ev) => setDraft(ev.target.value)}
            placeholder="给邻居留言…"
            onKeyDown={(ev) => {
              if (ev.key === 'Enter') void send();
            }}
          />
          <button type="button" disabled={!draft.trim()} onClick={() => void send()}>
            发送
          </button>
        </div>
      </div>
    </div>
  );
}
