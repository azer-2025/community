import { ChevronRight, Clock3, MapPin, Megaphone, Pin, Users } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, IosSegmented, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, getNotices, type Notice } from '../api';
import { agoText, timeParts } from '../parts';
import '../notices.css';

type Tab = 'notice' | 'activity';

/** 社区公告：「公告」置顶的在前、3 天内的标「新」；「活动」是社区办的活动，看时间、地点、名额。 */
export default function Notices() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'activity' ? 'activity' : 'notice';
  const [rows, reload, error] = useLoad(() => getNotices(tab), [tab]);
  return (
    <div className="r-page gv-page gv-bulletins">
      <NavBar title="物业公告" />
      <div className="r-scroll gv-scroll">
        <IosSegmented<Tab>
          ariaLabel="社区消息"
          value={tab}
          onChange={(t) => setParams(t === 'notice' ? {} : { tab: t }, { replace: true })}
          options={[
            { value: 'notice', label: '公告' },
            { value: 'activity', label: '活动' },
          ]}
        />
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !rows ? (
          <Skeleton className="gv-stack">
            {[0, 1, 2].map((i) => (
              <div key={i} className="gv-post">
                <Sk w={42} h={42} r={13} />
                <SkText widths={['44%', '90%', '74%']} size={15} gap={10} />
              </div>
            ))}
          </Skeleton>
        ) : rows.length === 0 ? (
          <p className="gv-empty">{tab === 'notice' ? '还没有公告' : '最近没有社区活动'}</p>
        ) : (
          <div className="gv-stack">
            {rows.map((n) =>
              n.kind === 'activity' ? <EventCard key={n.id} n={n} /> : <NoticeCard key={n.id} n={n} />,
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function NoticeCard({ n }: { n: Notice }) {
  const Icon = n.pinned ? Pin : Megaphone;
  return (
    <Link to={`${BASE}/notices/${n.id}`} className={`gv-post${n.pinned ? ' is-pinned' : ''}`}>
      <span className="gv-post-icon">
        <Icon size={21} aria-hidden="true" />
      </span>
      <span className="gv-post-copy">
        <span className="gv-post-meta">
          {n.pinned ? '置顶公告' : '社区公告'}
          {n.new && <span className="gv-post-new">新</span>}
          <time dateTime={n.created_at}>{agoText(n.created_at)}</time>
        </span>
        <strong>{n.title}</strong>
        {n.summary && <span className="gv-post-summary">{n.summary}</span>}
      </span>
      <ChevronRight size={17} aria-hidden="true" />
    </Link>
  );
}

function EventCard({ n }: { n: Notice }) {
  const d = n.start_at ? timeParts(n.start_at) : null;
  const past = n.end_at ? new Date(n.end_at) < new Date() : false;
  return (
    <Link to={`${BASE}/notices/${n.id}`} className={`gv-post gv-event${past ? ' is-past' : ''}`}>
      <span className="gv-post-date">
        {d ? (
          <>
            <span>{d.month}月</span>
            <b>{d.day}</b>
            {d.weekday}
          </>
        ) : (
          '待定'
        )}
      </span>
      <span className="gv-post-copy">
        <strong>
          {n.title}
          {n.new && <span className="gv-post-new">新</span>}
        </strong>
        <span className="gv-event-info">
          {d && (
            <span>
              <Clock3 size={14} aria-hidden="true" />
              {d.time} 开始
            </span>
          )}
          {n.place && (
            <span>
              <MapPin size={14} aria-hidden="true" />
              {n.place}
            </span>
          )}
        </span>
      </span>
      <ChevronRight size={17} aria-hidden="true" />
      <span className="gv-event-count">
        <Users size={16} aria-hidden="true" />
        {past ? (
          '已结束'
        ) : n.capacity > 0 ? (
          <>
            <span>
              已报 <b>{n.signup_count}</b> / {n.capacity} 人
            </span>
            <span className="gv-event-meter" aria-hidden="true">
              <span style={{ width: `${Math.min(100, (100 * n.signup_count) / n.capacity)}%` }} />
            </span>
          </>
        ) : n.signup_count ? (
          `已报 ${n.signup_count} 人`
        ) : (
          '不限人数'
        )}
      </span>
    </Link>
  );
}
