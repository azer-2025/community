import { ChevronRight } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, getNotices, type Notice } from '../api';
import { agoText, Seg, timeParts } from '../parts';
import { NoticeRowsSkeleton } from './Home';

type Tab = 'notice' | 'activity';

/** 社区公告：「公告」置顶的在前、3 天内的标「新」；「活动」是社区办的活动，看时间、地点、名额。 */
export default function Notices() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'activity' ? 'activity' : 'notice';
  const [rows, reload, error] = useLoad(() => getNotices(tab), [tab]);
  return (
    <div className="r-page gv-page">
      <NavBar title="社区公告" />
      <div className="r-scroll gv-scroll">
        <div className="gv-seg-wrap">
          <Seg<Tab>
            value={tab}
            onChange={(t) => setParams(t === 'notice' ? {} : { tab: t }, { replace: true })}
            items={[
              ['notice', '公告'],
              ['activity', '活动'],
            ]}
          />
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !rows ? (
          tab === 'notice' ? (
            <NoticeRowsSkeleton n={4} />
          ) : (
            <EventCardsSkeleton />
          )
        ) : rows.length === 0 ? (
          <p className="gv-empty">{tab === 'notice' ? '还没有公告' : '最近没有社区活动'}</p>
        ) : tab === 'notice' ? (
          <div className="gv-card gv-list">
            {rows.map((n) => (
              <Link key={n.id} to={`${BASE}/notices/${n.id}`} className="gv-row">
                <Emoji e={n.pinned ? '📌' : '📢'} size={20} tile={40} color={n.pinned ? '#ff3b30' : '#3370ff'} />
                <span className="gv-row-main">
                  <b>
                    {n.pinned && <em className="gv-tag red">置顶</em>}
                    {n.new && <em className="gv-tag orange">新</em>}
                    {n.title}
                  </b>
                  <small>
                    {agoText(n.created_at)}
                    {n.summary && ` · ${n.summary}`}
                  </small>
                </span>
                <ChevronRight className="gv-chev" size={18} />
              </Link>
            ))}
          </div>
        ) : (
          <div className="gv-stack">
            {rows.map((n) => (
              <EventCard key={n.id} n={n} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 活动卡：左边撕票样式的日历块，右边活动名、几点、在哪、报了几人 */
function EventCard({ n }: { n: Notice }) {
  const d = n.start_at ? timeParts(n.start_at) : null;
  const past = n.end_at ? new Date(n.end_at) < new Date() : false;
  return (
    <Link to={`${BASE}/notices/${n.id}`} className={`gv-ev${past ? ' off' : ''}`}>
      <span className="gv-date">
        <small>{d ? `${d.month}月` : ''}</small>
        <b>{d?.day ?? '—'}</b>
        <small>{d?.weekday ?? ''}</small>
      </span>
      <span className="gv-ev-tx">
        <b>
          {n.new && <em className="gv-tag orange">新</em>}
          {n.title}
        </b>
        <small>
          {d && `${d.time} 开始`}
          {n.place && ` · ${n.place}`}
        </small>
        <small>
          {past
            ? '已结束'
            : n.capacity
              ? `已报 ${n.signup_count} / ${n.capacity} 人`
              : n.signup_count
                ? `已报 ${n.signup_count} 人`
                : '不限人数'}
        </small>
      </span>
      <ChevronRight className="gv-chev" size={18} />
    </Link>
  );
}

function EventCardsSkeleton() {
  return (
    <Skeleton className="gv-stack">
      {[0, 1, 2].map((i) => (
        <div key={i} className="gv-ev">
          <Sk w={54} h={66} r={14} />
          <span className="gv-ev-tx">
            <SkText widths={[i === 1 ? '62%' : '80%', '70%', '40%']} size={14} gap={8} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}
