import { useParams } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { getNotice } from '../api';
import { spanText, whenText } from '../parts';

/** 一条公告或活动的全文。活动报名：通知与活动还没有居民报名接口（D-147），这里只展示时间、地点、名额。 */
export default function NoticeDetail() {
  const { id = '' } = useParams();
  const [n, reload, error] = useLoad(() => getNotice(id), [id]);
  const activity = n?.kind === 'activity';
  return (
    <div className="r-page gv-page">
      <NavBar title={activity ? '社区活动' : '社区公告'} />
      <div className="r-scroll gv-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !n ? (
          <Skeleton>
            <div className="gv-card">
              <SkText widths={['86%', '50%']} size={20} gap={10} />
              <Sk w={140} h={12} style={{ marginTop: 12 }} />
              <SkText widths={['98%', '94%', '97%', '60%']} size={16} gap={12} style={{ marginTop: 20 }} />
            </div>
          </Skeleton>
        ) : (
          <>
            <article className="gv-card gv-article">
              <div className="gv-article-tags">
                {n.pinned && <em className="gv-tag red">置顶</em>}
                {n.new && <em className="gv-tag orange">新</em>}
              </div>
              <h1>{n.title}</h1>
              <small>{whenText(n.created_at)} 发布</small>
              {activity && (
                <div className="gv-facts">
                  {n.start_at && (
                    <div>
                      <Emoji e="🕘" size={18} />
                      <span>
                        {whenText(n.start_at)}
                        {n.end_at && ` · ${spanText(n.start_at, n.end_at)}`}
                      </span>
                    </div>
                  )}
                  {n.place && (
                    <div>
                      <Emoji e="📍" size={18} />
                      <span>{n.place}</span>
                    </div>
                  )}
                  <div>
                    <Emoji e="👥" size={18} />
                    <span>
                      {n.capacity
                        ? `名额 ${n.capacity} 人，已报 ${n.signup_count} 人`
                        : `不限人数，已报 ${n.signup_count} 人`}
                    </span>
                  </div>
                </div>
              )}
              <p className="gv-article-body">{n.body || '（没有正文）'}</p>
            </article>
            {activity && <p className="gv-note">线上报名还在准备中，想参加可以直接到现场，或问问物业服务中心。</p>}
          </>
        )}
      </div>
    </div>
  );
}
