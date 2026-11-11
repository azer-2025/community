import { Bell } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getInbox } from './api';
import './inbox.css';

/**
 * 首页右上角的小铃铛（D-119）：带未读数，点进「消息」。每次回到首页重新取一次未读数。
 * 取不到时铃铛照常显示，角标换成灰色的「!」并在读屏文字里说明，不装作没有未读。
 */
export function InboxBell() {
  const [unread, setUnread] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    getInbox().then(
      (p) => alive && setUnread(p.unread),
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
    };
  }, []);
  const label = failed ? '消息（未读数没取到）' : unread ? `消息，${unread} 条未读` : '消息';
  return (
    <Link to="/s/inbox/" className="ib-bell" aria-label={label}>
      <Bell size={22} strokeWidth={1.9} />
      {failed ? (
        <i className="ib-badge gray">!</i>
      ) : unread ? (
        <i className="ib-badge">{unread > 99 ? '99+' : unread}</i>
      ) : null}
    </Link>
  );
}
