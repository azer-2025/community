import { CircleCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppleChipGroup, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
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
  else if (!home) body = <PlanSkeleton />;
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
        <AppleChipGroup
          options={plan.weeks.map((w) => ({ value: String(w.week), label: `第 ${w.week} 周` }))}
          value={String(current.week)}
          onChange={(v) => setWeek(Number(v))}
          ariaLabel="选择训练周"
          variant="track"
          fullWidth={plan.weeks.length <= 4}
        />
        <div key={current.week} className="ap-pane-enter">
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
        </div>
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

/** 完整计划骨架：日期一行、4 个周切换胶囊、这周重点一行、两天的卡片（标题 + 分钟，五个动作行：名字、量、一行要点） */
function PlanSkeleton() {
  return (
    <Skeleton>
      <Sk w={230} h={15} style={{ margin: '14px 20px 0' }} />
      <div className="ft-tabs">
        {[1, 2, 3, 4].map((w) => (
          <Sk key={w} w="25%" h={36} r={18} className={w === 1 ? 'ft-sk-brand' : undefined} style={{ flex: 1 }} />
        ))}
      </div>
      <Sk w={200} h={15} style={{ margin: '16px 20px 0' }} />
      {[0, 1].map((k) => (
        <section key={k} className="r-card ft-dayc">
          <header className="ft-sk-mid">
            <Sk w={150} h={17} />
            <Sk w={50} h={13} />
          </header>
          <ol className="ft-items">
            {['44%', '32%', '38%', '28%', '40%'].map((w) => (
              <li key={w}>
                <div>
                  <Sk w={w} h={16} style={{ margin: '5px 0' }} />
                  <Sk w={56} h={15} className="ft-sk-brand" style={{ margin: '5px 0' }} />
                </div>
                <Sk w="64%" h={13} style={{ marginTop: 8 }} />
              </li>
            ))}
          </ol>
        </section>
      ))}
    </Skeleton>
  );
}
