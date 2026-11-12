import { Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { getStaffing, type Segment, type Staffing as StaffingData } from '../api/shop';
import { SubPage } from './Layout';
import './biz.css';

/** 一天的时间条：营业时间里每段几个人，人多的颜色深 */
function Day({ name, segs, busiest }: { name: string; segs: Segment[]; busiest?: { hour: string; orders: number } }) {
  const hours = (s: Segment) => {
    const a = Number(s.start.slice(0, 2));
    const b = Number(s.end.slice(0, 2)) || 24;
    return (b - a + 24) % 24 || 24;
  };
  const total = segs.reduce((n, s) => n + hours(s), 0) || 1;
  const most = Math.max(...segs.map((s) => s.staff), 1);
  return (
    <div className="mc-shift">
      <div className="mc-shift-h">
        <b>{name}</b>
        {busiest && (
          <span>
            最忙 {busiest.hour} 前后，平均 {busiest.orders} 单 / 小时
          </span>
        )}
      </div>
      <div className="mc-shift-bar">
        {segs.map((s) => (
          <i
            key={s.start}
            style={{ flex: hours(s), opacity: 0.35 + (0.65 * s.staff) / most }}
            title={`${s.start}–${s.end} ${s.staff} 人`}
          >
            {s.staff}
          </i>
        ))}
      </div>
      <ul>
        {segs.map((s) => (
          <li key={s.start}>
            <span>
              {s.start}–{s.end}
            </span>
            <b>{s.staff} 人</b>
            <small>{Math.round((hours(s) / total) * 100)}% 的营业时间</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * 排班建议（B4-48）：按最近 4 周每小时的单数（周边好店 + 收银导入的按小时单数），工作日、周末分开，
 * 一人一小时接待得过来几单按经营类别算（docs/rules/shop.md「排班建议」）。店长才能看。
 */
export function Staffing({ back }: { back: () => void }) {
  const [list, setList] = useState<StaffingData[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    getStaffing().then(setList, (e: unknown) => setError(e instanceof ApiError ? e.message : String(e)));
  }, []);
  return (
    <SubPage title="排班建议" back={back}>
      <p className="mc-note">按最近 4 周每小时的单数算，工作日、周末分开；营业时间里每个时段至少 1 个人</p>
      {error && <div className="dm-banner">没读出来：{error}</div>}
      {!list && !error && <i className="sk mc-ord-sk" />}
      {list?.map((s) => (
        <section key={s.store_id}>
          <div className="dm-sec">
            <b>{s.store}</b>
            <span>
              <Users size={14} /> 每人每小时约 {s.capacity} 单
            </span>
          </div>
          <div className="dm-group mc-shifts">
            {s.days_with_data === 0 ? (
              <div className="dm-empty">最近 4 周没有按小时的订单数据，排不了。导入带下单时间的订单明细后再看</div>
            ) : (
              <>
                <Day name="工作日" segs={s.weekday} busiest={s.busiest_weekday} />
                <Day name="周末" segs={s.weekend} busiest={s.busiest_weekend} />
              </>
            )}
          </div>
        </section>
      ))}
    </SubPage>
  );
}
