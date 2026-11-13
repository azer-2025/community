import { Check, CircleCheck, SkipForward, Timer, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { amountText, BASE, type Exercise, getPlan, type Logged, logSession } from '../api';
import { Figure } from '../Figure';

const PAINS = Array.from({ length: 11 }, (_, i) => i);

function clock(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** 保持几秒：点一下开始倒计时，到 0 提示放松 */
function Hold({ seconds }: { seconds: number }) {
  const [left, setLeft] = useState<number | null>(null);
  useEffect(() => {
    if (left === null || left <= 0) return;
    const t = window.setTimeout(() => setLeft((n) => (n === null ? null : n - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [left]);
  return (
    <button type="button" className={`rh-hold${left ? ' on' : ''}`} onClick={() => setLeft(seconds)}>
      <Timer size={18} />
      {left === null ? `开始保持 ${seconds} 秒` : left > 0 ? `保持住… ${left}` : '好，放松'}
    </button>
  );
}

function Step({
  e,
  index,
  total,
  done,
  onSet,
  onNext,
}: {
  e: Exercise;
  index: number;
  total: number;
  done: number;
  onSet: () => void;
  onNext: () => void;
}) {
  const finished = done >= e.sets;
  return (
    <section className="r-card rh-step">
      <small className="rh-step-no">
        第 {index + 1} / {total} 个动作
      </small>
      <div className="rh-step-fig">
        <Figure pose={e.pose} size={180} />
      </div>
      <h2>{e.name}</h2>
      <p className="rh-amount">{amountText(e)}</p>
      <ol className="rh-how">
        {e.how.map((h) => (
          <li key={h}>{h}</li>
        ))}
      </ol>
      <p className="rh-ex-caution">注意：{e.caution}</p>
      {e.hold > 0 && !finished && <Hold key={done} seconds={e.hold} />}
      <div className="rh-sets" role="img" aria-label={`做了 ${done} 组，共 ${e.sets} 组`}>
        {Array.from({ length: e.sets }, (_, i) => `set-${i}`).map((k, i) => (
          <i key={k} className={i < done ? 'on' : ''}>
            {i < done ? <Check size={14} strokeWidth={3} /> : i + 1}
          </i>
        ))}
      </div>
      <div className="rh-step-act">
        {finished ? (
          <Button block onClick={onNext}>
            <CircleCheck size={18} />
            {index + 1 < total ? '下一个动作' : '练完了'}
          </Button>
        ) : (
          <>
            <Button kind="ghost" onClick={onNext}>
              <SkipForward size={16} />
              {done ? '只做这些' : '跳过'}
            </Button>
            <Button onClick={onSet}>
              完成第 {done + 1} 组（{e.reps} 次）
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

/** 跟着练：一个个动作往下走，总计时、每组计数、有保持的倒计时；最后选疼几分、打卡。 */
export default function Train() {
  const navigate = useNavigate();
  const toast = useToast();
  const [info, reload, error] = useLoad(getPlan, []);
  const [idx, setIdx] = useState(0);
  const [sets, setSets] = useState<Record<string, number>>({});
  const [sec, setSec] = useState(0);
  const [pain, setPain] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Logged>();
  const started = useRef(Date.now());
  const exercises = info?.plan?.program.exercises ?? [];
  const ending = exercises.length > 0 && idx >= exercises.length;

  useEffect(() => {
    if (ending || result) return;
    const t = window.setInterval(() => setSec(Math.round((Date.now() - started.current) / 1000)), 1000);
    return () => window.clearInterval(t);
  }, [ending, result]);

  if (error) {
    return (
      <div className="r-page rh-page">
        <NavBar title="跟着练" />
        <ErrorState message={error} onRetry={reload} />
      </div>
    );
  }
  if (!info) {
    return (
      <div className="r-page rh-page">
        <NavBar title="跟着练" />
        <TrainSkeleton />
      </div>
    );
  }
  if (!info.plan) {
    return (
      <div className="r-page rh-page">
        <NavBar title="跟着练" />
        <div className="r-state">
          <p>还没选康复方案</p>
          <Button onClick={() => navigate(BASE, { replace: true })}>去选一个</Button>
        </div>
      </div>
    );
  }

  const done = exercises.filter((e) => (sets[e.key] ?? 0) > 0);
  const submit = () => {
    if (pain === null) {
      toast('选一下练完疼几分', 'err');
      return;
    }
    setBusy(true);
    logSession({
      exercises: done.map((e) => ({ key: e.key, sets: sets[e.key] })),
      seconds: sec,
      pain,
      note,
    }).then(
      (r) => {
        setBusy(false);
        setResult(r);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };

  return (
    <div className="r-page rh-page">
      <NavBar
        title={info.plan.program.name}
        right={
          <span className="rh-clock">
            <Timer size={15} />
            {clock(sec)}
          </span>
        }
      />
      <div className="r-scroll rh-scroll">
        {result ? (
          <section className="r-card rh-result">
            {result.stop ? (
              <div className="rh-stop" role="alert">
                <TriangleAlert size={22} />
                <div>
                  <b>疼到 {result.session.pain} 分了，先停一停</b>
                  <small>接下来先别练，联系您的康复师或医生问问；疼得厉害、伤口红肿发热请及时就医。</small>
                </div>
              </div>
            ) : (
              <span className="rh-result-ic">
                <CircleCheck size={40} strokeWidth={1.6} />
              </span>
            )}
            <h2>打卡成功</h2>
            <p>
              练了 {Math.max(1, Math.round(result.session.seconds / 60))} 分钟，{done.length} 个动作，疼痛{' '}
              {result.session.pain} 分（{result.pain_text}）
            </p>
            <p>
              完成率 {result.progress.rate}%，连续 {result.progress.streak} 天
            </p>
            <Button block onClick={() => navigate(BASE, { replace: true })}>
              回到首页
            </Button>
          </section>
        ) : ending ? (
          <section className="r-card rh-end">
            <h2>{done.length ? '练完了，辛苦啦' : '这次一个动作都没做'}</h2>
            <p>
              用时 {clock(sec)}，做了 {done.length} / {exercises.length} 个动作
            </p>
            {done.length > 0 ? (
              <>
                <h3>练完疼几分？</h3>
                <p className="rh-sub">0 是不疼，10 是疼得受不了</p>
                <div className="rh-pains">
                  {PAINS.map((n) => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={pain === n}
                      className={`${pain === n ? 'on' : ''}${n >= (info.pain_stop ?? 7) ? ' hi' : ''}`}
                      onClick={() => setPain(n)}
                    >
                      {n}
                    </button>
                  ))}
                </div>
                <textarea
                  className="rh-text"
                  value={note}
                  maxLength={200}
                  rows={2}
                  placeholder="想跟康复师说的（选填），比如：直腿抬高抬不到一拳高"
                  onChange={(e) => setNote(e.target.value)}
                />
                <Button block loading={busy} onClick={submit}>
                  打卡
                </Button>
              </>
            ) : (
              <Button block onClick={() => setIdx(0)}>
                从头再练
              </Button>
            )}
          </section>
        ) : (
          <Step
            e={exercises[idx]}
            index={idx}
            total={exercises.length}
            done={sets[exercises[idx].key] ?? 0}
            onSet={() => setSets((s) => ({ ...s, [exercises[idx].key]: (s[exercises[idx].key] ?? 0) + 1 }))}
            onNext={() => setIdx((i) => i + 1)}
          />
        )}
        <p className="rh-note">练的时候头晕、胸闷、疼得厉害，马上停下来。{info.disclaimer}</p>
      </div>
    </div>
  );
}

/** 跟着练第一个动作：第几个、大示意图、动作名大字、次数、三条要领、注意、保持按钮、组数圆点、跳过/完成一组 */
function TrainSkeleton() {
  return (
    <Skeleton className="r-scroll rh-scroll">
      <section className="r-card rh-step">
        <Sk w={92} h={12} />
        <Sk w="100%" h={144} r={12} style={{ margin: '8px 0' }} />
        <Sk w="38%" h={26} r={8} />
        <Sk w="52%" h={15} style={{ marginTop: 8 }} />
        <SkText widths={['74%', '88%', '56%']} size={16} gap={13} style={{ marginTop: 16, paddingLeft: 22 }} />
        <Sk w="80%" h={14} style={{ marginTop: 14 }} />
        <Sk w="100%" h={44} r={12} style={{ marginTop: 12 }} />
        <div className="rh-sets">
          {[1, 2, 3].map((k) => (
            <Sk key={k} w={34} h={34} r="50%" />
          ))}
        </div>
        <div className="rh-step-act">
          <Sk w={88} h={44} r={12} />
          <Sk h={44} r={12} style={{ flex: 1 }} />
        </div>
      </section>
    </Skeleton>
  );
}
