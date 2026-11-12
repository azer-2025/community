import { CircleCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { BASE, dayText, getHome } from '../api';
import { AiTag } from './Home';

/** 完整 4 周计划：按周切换，每天的动作和要点，打过卡的打勾。 */
export default function Plan() {
  const [home, reload, error] = useLoad(getHome);
  const [week, setWeek] = useState(1);
  useEffect(() => {
    if (home?.stats) setWeek(home.stats.week);
  }, [home]);

  let body: React.ReactNode;
  if (error) body = <ErrorState message={error} onRetry={reload} />;
  else if (!home) body = <Loading />;
  else if (!home.plan)
    body = (
      <Empty>
        还没有训练计划，<Link to={BASE}>回首页排一个</Link>
      </Empty>
    );
  else {
    const plan = home.plan;
    const done = new Set((home.checkins ?? []).map((c) => `${c.week}-${c.day}`));
    const current = plan.weeks.find((w) => w.week === week) ?? plan.weeks[0];
    body = (
      <>
        <p className="ft-tip">
          {dayText(plan.start_date)} 到 {dayText(plan.end_date)} <AiTag />
        </p>
        <div className="ft-tabs" role="tablist">
          {plan.weeks.map((w) => (
            <button
              key={w.week}
              type="button"
              role="tab"
              aria-selected={w.week === current.week}
              className={w.week === current.week ? 'on' : ''}
              onClick={() => setWeek(w.week)}
            >
              第 {w.week} 周
            </button>
          ))}
        </div>
        {current.focus && <p className="ft-tip">这周重点：{current.focus}</p>}
        {current.days.map((d) => {
          const ok = done.has(`${current.week}-${d.day}`);
          return (
            <section key={d.day} className="r-card ft-dayc">
              <header>
                <b>
                  第 {d.day} 天 · {d.title}
                </b>
                <small>{d.minutes} 分钟</small>
                {ok && (
                  <span className="ft-done">
                    <CircleCheck size={16} /> 练过了
                  </span>
                )}
              </header>
              <ol className="ft-items">
                {d.items.map((it) => (
                  <li key={it.name}>
                    <div>
                      <b>{it.name}</b>
                      <span>{it.amount}</span>
                    </div>
                    {it.tip && <small>{it.tip}</small>}
                  </li>
                ))}
              </ol>
              {!ok && home.stats && current.week <= home.stats.week && (
                <Link className="ft-go" to={`${BASE}/day?week=${current.week}&day=${d.day}`}>
                  练这一天
                </Link>
              )}
            </section>
          );
        })}
        <p className="ft-note">{home.disclaimer}</p>
      </>
    );
  }
  return (
    <div className="r-page ft-page">
      <NavBar title="训练计划" />
      <div className="r-scroll ft-scroll">{body}</div>
    </div>
  );
}
