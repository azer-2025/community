import { ChevronRight, FileText, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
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
          <Loading />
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
                  <FileText size={22} className="wk-file" />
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
