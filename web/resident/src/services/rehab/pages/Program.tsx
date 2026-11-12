import { CircleAlert, Play } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { amountText, BASE, getPlan, getProgram, startPlan } from '../api';
import { Figure } from '../Figure';

/** 方案详情：每个动作的示意图、要领、次数、注意事项；开始这个方案（可写一句手术或发病情况，给康复师看）。 */
export default function Program() {
  const { key = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [p, reload, error] = useLoad(() => getProgram(key), [key]);
  const [info] = useLoad(getPlan, []);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const current = info?.plan?.program.key === key;

  const start = () => {
    if (info?.plan && !window.confirm(`现在在练「${info.plan.program.name}」，换成这个方案吗？原来的记录还在`)) return;
    setBusy(true);
    startPlan(key, note).then(
      () => {
        toast('开始了，照着动作慢慢练');
        navigate(BASE, { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };

  return (
    <div className="r-page rh-page">
      <NavBar title={p?.name ?? '康复方案'} />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !p ? (
        <Loading />
      ) : (
        <>
          <div className="r-scroll rh-scroll rh-pad-b">
            <section className="r-card rh-prog-head">
              <h2>{p.name}</h2>
              <p>适合：{p.for}</p>
              <small>
                {p.exercises.length} 个动作 · 每周练 {p.days_per_week} 天 · 一个疗程 {p.weeks} 周
              </small>
            </section>
            <div className="rh-caution" role="note">
              <CircleAlert size={18} />
              <p>{p.caution}</p>
            </div>
            <ol className="rh-exs">
              {p.exercises.map((e, i) => (
                <li key={e.key} className="r-card rh-ex">
                  <div className="rh-ex-top">
                    <Figure pose={e.pose} size={96} />
                    <div>
                      <small>
                        第 {i + 1} 个 · {e.pose_name}
                      </small>
                      <h3>{e.name}</h3>
                      <p className="rh-amount">{amountText(e)}</p>
                    </div>
                  </div>
                  <ol className="rh-how">
                    {e.how.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ol>
                  <p className="rh-ex-caution">注意：{e.caution}</p>
                </li>
              ))}
            </ol>
            {!current && (
              <label className="r-card rh-note-in">
                <span>说一下您的情况（选填，给康复师看）</span>
                <textarea
                  value={note}
                  maxLength={200}
                  rows={3}
                  placeholder="比如：10 月 20 日做的右膝关节置换，现在能扶着走"
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            )}
            <p className="rh-note">{p.disclaimer}</p>
          </div>
          <div className="rh-actions">
            {current ? (
              <Button block onClick={() => navigate(`${BASE}/train`)}>
                <Play size={18} />
                开始今天的训练
              </Button>
            ) : (
              <Button block loading={busy} onClick={start}>
                开始这个方案
              </Button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
