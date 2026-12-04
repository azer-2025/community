import { useParams } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { type ComplaintStatus, getComplaint, timeText } from '../api';

const TONE: Record<ComplaintStatus, 'blue' | 'orange' | 'green' | 'gray'> = {
  submitted: 'blue',
  processing: 'orange',
  replied: 'green',
  closed: 'gray',
};

export default function Detail() {
  const { id = '' } = useParams();
  const [item, reload, error] = useLoad(() => getComplaint(id), [id]);
  return (
    <div className="r-page cp-page">
      <NavBar title="处理进度" />
      <div className="r-scroll cp-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !item ? (
          <Skeleton className="r-card">
            <Sk w="70%" h={24} />
            <Sk w="100%" h={120} style={{ marginTop: 20 }} />
          </Skeleton>
        ) : (
          <>
            <article className="r-card cp-detail">
              <div className="cp-detail-head">
                <Emoji e={item.kind === 'complaint' ? '📣' : '💡'} size={23} tile={44} color="#3370ff" />
                <span>
                  <b>{item.no}</b>
                  <small>
                    {item.kind_name} · {item.category_name}
                  </small>
                </span>
                <Pill tone={TONE[item.status]}>{item.status_name}</Pill>
              </div>
              <h1>{item.title}</h1>
              <p>{item.content}</p>
            </article>
            {item.reply && (
              <section className="r-card cp-reply">
                <span>物业回复</span>
                <p>{item.reply}</p>
                {item.replied_at && <small>{timeText(item.replied_at)}</small>}
              </section>
            )}
            <section className="r-card cp-timeline">
              <h2>处理进度</h2>
              {(item.events ?? []).map((event, index) => (
                <div key={event.id} className="cp-event">
                  <span className={`cp-dot${index === (item.events?.length ?? 0) - 1 ? ' on' : ''}`} />
                  <div>
                    <b>{event.status_name}</b>
                    <small>
                      {event.actor} · {timeText(event.created_at)}
                    </small>
                    {event.note && <p>{event.note}</p>}
                  </div>
                </div>
              ))}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
