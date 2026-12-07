import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { communityUnread, type Unread } from './v5api';

/** 有人联系你时，首页顶部弹一条（D-254）：15 秒轮询一次，点「查看」直接进对话 */
export default function CommunityPing() {
  const nav = useNavigate();
  const [msg, setMsg] = useState<Unread['latest_item']>(null);
  const [show, setShow] = useState(false);
  const lastId = useRef(0);

  useEffect(() => {
    let alive = true;
    const tick = () => {
      communityUnread()
        .then((u) => {
          if (!alive || !u.latest_item) return;
          const id = new Date(u.latest_item.at).getTime();
          if (u.item_messages > 0 && id > lastId.current) {
            lastId.current = id;
            setMsg(u.latest_item);
            setShow(true);
          }
        })
        .catch(() => {});
    };
    tick();
    const timer = setInterval(tick, 15000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  if (!show || !msg) return null;
  return (
    <div
      style={{
        position: 'fixed',
        top: 12,
        left: 12,
        right: 12,
        zIndex: 90,
        background: '#fff',
        borderRadius: 16,
        padding: '12px 14px',
        boxShadow: '0 8px 28px rgba(0,0,0,.16)',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <div style={{ fontSize: 22 }}>🛍️</div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 15, fontWeight: 700 }}>
          {msg.from_name} 找你问「{msg.item_title}」
        </div>
        <div
          style={{
            fontSize: 13,
            color: 'var(--label3)',
            marginTop: 2,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {msg.body}
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          setShow(false);
          nav(`/s/community/items/${msg.item_id}/chat`);
        }}
        style={{
          height: 32,
          padding: '0 12px',
          border: 0,
          borderRadius: 10,
          background: 'var(--brand)',
          color: '#fff',
          fontSize: 13,
          fontWeight: 600,
        }}
      >
        查看
      </button>
      <button
        type="button"
        aria-label="关闭"
        onClick={() => setShow(false)}
        style={{
          width: 28,
          height: 28,
          border: 0,
          borderRadius: 14,
          background: 'var(--fill)',
          color: 'var(--label2)',
          fontSize: 14,
        }}
      >
        ✕
      </button>
    </div>
  );
}
