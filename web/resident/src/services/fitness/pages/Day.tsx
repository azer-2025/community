import { Check } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, checkin, getHome, getOptions } from '../api';

/** 今天练的这一天：逐个勾选动作，练完选感觉打卡。页面开着时计时，打卡时带上练了几分钟。 */
export default function Day() {
  const [params] = useSearchParams();
  const week = Number(params.get('week'));
  const dayNo = Number(params.get('day'));
  const navigate = useNavigate();
  const toast = useToast();
  const [data, reload, error] = useLoad(() => Promise.all([getHome(), getOptions()]));
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [feel, setFeel] = useState('');
  const [busy, setBusy] = useState(false);
  const started = useRef(Date.now());
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const t = window.setInterval(() => setSecs(Math.round((Date.now() - started.current) / 1000)), 1000);
    return () => clearInterval(t);
  }, []);

  const shell = (body: React.ReactNode, actions?: React.ReactNode) => (
    <div className="r-page ft-page">
      <NavBar title="今天的训练" />
      <div className="r-scroll ft-scroll">{body}</div>
      {actions}
    </div>
  );
  if (error) return shell(<ErrorState message={error} onRetry={reload} />);
  if (!data)
    return shell(
      <DaySkeleton />,
      <div className="ft-actions">
        <Button block disabled>
          选一下感觉再打卡
        </Button>
      </div>,
    );
  const [home, opt] = data;
  const day = home.plan?.weeks.find((w) => w.week === week)?.days.find((d) => d.day === dayNo);
  if (!day) return shell(<Empty>计划里没有这一天，回首页看看</Empty>);
  const done = (home.checkins ?? []).some((c) => c.week === week && c.day === dayNo);

  const toggle = (name: string) =>
    setTicked((s) => {
      const n = new Set(s);
      if (n.has(name)) n.delete(name);
      else n.add(name);
      return n;
    });
  const submit = () => {
    setBusy(true);
    checkin({ week, day: dayNo, feel, minutes: Math.max(1, Math.round(secs / 60)) }).then(
      () => {
        toast('打卡成功，练得不错');
        navigate(BASE, { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  const mm = String(Math.floor(secs / 60)).padStart(2, '0');
  const ss = String(secs % 60).padStart(2, '0');

  return shell(
    <>
      <section className="r-card ft-hero">
        <div className="ft-hero-top">
          <small>
            第 {week} 周 · 第 {dayNo} 天 · 约 {day.minutes} 分钟
          </small>
          <b className="ft-clock">
            {mm}:{ss}
          </b>
        </div>
        <h2 className="ft-h">{day.title}</h2>
        <p className="ft-sub">
          做完一个点一下，已完成 {ticked.size} / {day.items.length}
        </p>
      </section>
      <ol className="ft-checks">
        {day.items.map((it) => {
          const on = ticked.has(it.name);
          return (
            <li key={it.name}>
              <button type="button" className={on ? 'on' : ''} aria-pressed={on} onClick={() => toggle(it.name)}>
                <span className="ft-box">{on && <Check size={16} strokeWidth={3} />}</span>
                <span className="ft-ck-tx">
                  <b>{it.name}</b>
                  <span>{it.amount}</span>
                  {it.tip && <small>{it.tip}</small>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {done ? (
        <p className="ft-tip">这一天已经打过卡了。</p>
      ) : (
        <div className="r-card ft-q">
          <h3>练完感觉怎么样</h3>
          <div className="ft-chips">
            {Object.entries(opt.feels).map(([k, label]) => (
              <button
                key={k}
                type="button"
                aria-pressed={feel === k}
                className={feel === k ? 'on' : ''}
                onClick={() => setFeel(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      <p className="ft-note">练的时候胸闷、头晕、关节疼，马上停下休息；不舒服一直不好，请去看医生。</p>
    </>,
    !done && (
      <div className="ft-actions">
        <Button block disabled={!feel} loading={busy} onClick={submit}>
          {feel ? '练完了，打卡' : '选一下感觉再打卡'}
        </Button>
      </div>
    ),
  );
}

/** 今天训练的骨架：顶上卡（第几周第几天、计时、标题、完成几个），五个动作勾选行（方框、名字、量、要点） */
function DaySkeleton() {
  return (
    <Skeleton>
      <section className="r-card ft-hero">
        <div className="ft-hero-top ft-sk-mid">
          <Sk w={200} h={15} style={{ marginTop: 6 }} />
          <Sk w={80} h={26} r={8} />
        </div>
        <Sk w={110} h={19} r={6} style={{ marginTop: 16 }} />
        <Sk w={190} h={15} style={{ marginTop: 18 }} />
      </section>
      <ol className="ft-checks">
        {['36%', '26%', '30%', '24%', '40%'].map((w) => (
          <li key={w}>
            <div className="ft-sk-check">
              <Sk w={24} h={24} r={7} className="ft-sk-out" />
              <span className="ft-sk-col" style={{ gap: 9, paddingTop: 3 }}>
                <Sk w={w} h={17} />
                <Sk w={60} h={15} className="ft-sk-brand" />
                <Sk w={170} h={13} />
              </span>
            </div>
          </li>
        ))}
      </ol>
    </Skeleton>
  );
}
