import { Play } from 'lucide-react';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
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
        <ProgramSkeleton />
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
              <Emoji e="⚠️" size={19} className="rh-caution-ic" />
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

/** 方案详情：方案名大字 + 适合谁 + 疗程一行、橙色注意事项条、动作卡（示意图 + 第几个/名称/次数，三条要领，注意一行），底部开始按钮 */
function ProgramSkeleton() {
  return (
    <>
      <Skeleton className="r-scroll rh-scroll rh-pad-b">
        <section className="r-card rh-prog-head">
          <Sk w="56%" h={26} r={8} />
          <SkText widths={['94%', '62%']} size={14} gap={10} style={{ marginTop: 12 }} />
          <Sk w="66%" h={12} style={{ marginTop: 12 }} />
        </section>
        <div className="rh-caution rh-sk-caution">
          <Sk w={19} h={19} r={5} />
          <SkText widths={['92%', '86%', '40%']} size={14} gap={10} style={{ flex: 1 }} />
        </div>
        <ol className="rh-exs">
          {['42%', '30%'].map((w) => (
            <li key={w} className="r-card rh-ex">
              <div className="rh-ex-top">
                <Sk w={96} h={64} r={10} />
                <div style={{ flex: 1 }}>
                  <Sk w={78} h={12} />
                  <Sk w={w} h={19} r={6} style={{ marginTop: 7 }} />
                  <Sk w="64%" h={14} style={{ marginTop: 7 }} />
                </div>
              </div>
              <SkText widths={['78%', '90%', '58%']} size={16} gap={13} style={{ marginTop: 16, paddingLeft: 22 }} />
              <Sk w="84%" h={14} style={{ marginTop: 14 }} />
            </li>
          ))}
        </ol>
      </Skeleton>
      <div className="rh-actions">
        <Sk w="100%" h={44} r={12} />
      </div>
    </>
  );
}
