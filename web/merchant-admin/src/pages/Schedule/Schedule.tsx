import { Link } from 'react-router-dom';
import { getStaffing } from '../../api/shop';
import { Card, Empty, Loading, PageHead, useLoad } from '../../components';
import { useSession } from '../../session';
import './schedule.css';

/** 服务档期：按订单高峰算出来的排班建议，店长参考着排人。 */
export default function Schedule() {
  const { me } = useSession();
  const [groups, reload, error] = useLoad(() => getStaffing(), []);

  if (!groups) {
    if (error)
      return (
        <div className="page">
          <PageHead title="服务档期" />
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={reload}>
              重试
            </button>
          </Empty>
        </div>
      );
    return <Loading />;
  }

  const hasData = groups.some((g) => g.days_with_data > 0);

  return (
    <div className="page">
      <PageHead
        title="服务档期"
        sub={`${me.merchant.name} · 按最近几周的订单高峰给排班建议；预约时段和排号在「到店排队」里设置。`}
        actions={
          <Link className="btn" to="/booking">
            去设置预约排号
          </Link>
        }
      />

      {!hasData ? (
        <Card>
          <Empty>还没有足够的订单数据。等周边好店有了一周的订单，这里会按工作日、周末和高峰时段给出排班建议。</Empty>
        </Card>
      ) : (
        <div className="schedule-groups">
          {groups.map((g) => (
            <Card key={g.store_id} title={`${g.store} · ${g.hours || '营业时间未填'}`}>
              <div className="schedule-meta">
                <span>
                  参考最近 <b>{g.weeks}</b> 周
                </span>
                <span>
                  有数据 <b>{g.days_with_data}</b> 天
                </span>
                <span>
                  每人在岗约能接 <b>{g.capacity}</b> 单
                </span>
              </div>
              <p className="schedule-text">{g.text}</p>
              <div className="grid-2 schedule-segments">
                <SegmentTable title="工作日" segments={g.weekday} busiest={g.busiest_weekday} />
                <SegmentTable title="周末" segments={g.weekend} busiest={g.busiest_weekend} />
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function SegmentTable({
  title,
  segments,
  busiest,
}: {
  title: string;
  segments: { start: string; end: string; staff: number; peak: number }[];
  busiest?: { hour: string; orders: number };
}) {
  return (
    <div className="schedule-seg">
      <h3>{title}</h3>
      {busiest && (
        <p className="muted small">
          最忙 {busiest.hour}，约 {busiest.orders} 单
        </p>
      )}
      <table className="table compact">
        <thead>
          <tr>
            <th>时段</th>
            <th className="r">平均单量</th>
            <th className="r">建议在岗</th>
          </tr>
        </thead>
        <tbody>
          {segments.map((s) => (
            <tr key={s.start}>
              <td>
                {s.start}–{s.end}
              </td>
              <td className="r">{s.peak}</td>
              <td className="r">
                <b>{s.staff}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
