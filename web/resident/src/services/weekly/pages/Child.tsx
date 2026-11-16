import { ChevronRight, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { childPage, makeReport } from '../api';

const day = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

/** 一个孩子：最近 4 周可以生成（或重新生成）周报；历史周报。 */
export default function Child() {
  const id = Number(useParams().id);
  const toast = useToast();
  const navigate = useNavigate();
  const [data, reload, error] = useLoad(() => childPage(id), [id]);
  const [busy, setBusy] = useState('');

  const make = async (week: string) => {
    setBusy(week);
    try {
      const r = await makeReport(id, week);
      navigate(`/s/weekly/child/${id}/r/${r.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy('');
    }
  };

  return (
    <div className="r-page wk-page">
      <NavBar title={data ? `${data.child.nickname}的学情周报` : '学情周报'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <ChildSkeleton />
        ) : (
          <>
            <h3 className="r-sec-title">生成周报</h3>
            <div className="r-card wk-weeks">
              {data.weeks.map((w, i) => (
                <div key={w.week_start} className="wk-week">
                  <span>
                    <strong>{i === 0 ? '本周' : i === 1 ? '上周' : `${i} 周前`}</strong>
                    <small>
                      {day(w.week_start)}～{day(w.week_end)}
                    </small>
                  </span>
                  <Button
                    kind={w.done ? 'ghost' : 'primary'}
                    onClick={() => make(w.week_start)}
                    loading={busy === w.week_start}
                    disabled={!!busy}
                  >
                    <Sparkles size={16} />
                    {busy === w.week_start ? '正在写…' : w.done ? '重新生成' : '生成'}
                  </Button>
                </div>
              ))}
            </div>
            <p className="kd-note">生成要十几秒：汇总这一周的学习记录，AI 写点评和建议。同一周重新生成会覆盖上一份。</p>
            <h3 className="r-sec-title">历史周报</h3>
            {data.reports.length === 0 && <p className="kd-empty">还没有周报。</p>}
            <div className="kd-list">
              {data.reports.map((r) => (
                <Link key={r.id} to={`/s/weekly/child/${id}/r/${r.id}`} className="r-card kd-row">
                  <Emoji e="📄" size={22} tile={40} color="var(--kd-ink)" />
                  <span className="kd-row-main">
                    <strong>
                      {day(r.week_start)}～{day(r.week_end)}
                    </strong>
                    <small>
                      学了 {r.total_minutes} 分钟{r.weak.length ? ` · 要多练：${r.weak.slice(0, 3).join('、')}` : ''}
                    </small>
                  </span>
                  <ChevronRight size={18} />
                </Link>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 一个孩子页的骨架：「生成周报」卡里最近 4 周（本周/上周 + 日期，右边按钮），说明照常，历史周报一行 */
function ChildSkeleton() {
  return (
    <Skeleton>
      <h3 className="r-sec-title">生成周报</h3>
      <div className="r-card wk-weeks">
        {[0, 1, 2, 3].map((k) => (
          <div key={k} className="wk-week">
            <span className="wk-sk-col">
              <Sk w={k < 2 ? 36 : 44} h={17} />
              <Sk w={110} h={13} />
            </span>
            <Sk w={k === 1 ? 112 : 84} h={44} r={12} className={k === 1 ? undefined : 'wk-sk-tint'} />
          </div>
        ))}
      </div>
      <p className="kd-note">生成要十几秒：汇总这一周的学习记录，AI 写点评和建议。同一周重新生成会覆盖上一份。</p>
      <h3 className="r-sec-title">历史周报</h3>
      <div className="kd-list">
        <div className="r-card kd-row">
          <Sk w={40} h={40} r={13} className="wk-sk-tint" />
          <span className="kd-row-main">
            <SkText widths={['42%', '82%']} size={14} gap={9} />
          </span>
          <Sk w={18} h={18} r={4} />
        </div>
      </div>
    </Skeleton>
  );
}
