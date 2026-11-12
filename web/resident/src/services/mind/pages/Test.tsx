import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Empty, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { BASE, getMeta, submitTest } from '../api';

/** 答量表：一题一屏，选完自动下一题；最后一题选完提交，跳到结果页。 */
export default function Test() {
  const { scale = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [meta, reload, error] = useLoad(getMeta);
  const [answers, setAnswers] = useState<number[]>([]);
  const [index, setIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const s = meta?.scales.find((x) => x.key === scale);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!meta)
    return (
      <div className="r-page mi-page">
        <NavBar title="测评" />
        <Loading />
      </div>
    );
  if (!s)
    return (
      <div className="r-page mi-page">
        <NavBar title="测评" />
        <Empty>没有这个测评</Empty>
      </div>
    );

  const total = s.questions.length;
  const done = answers.length === total && answers.every((a) => a !== undefined);
  const choose = (opt: number) => {
    const next = [...answers];
    next[index] = opt;
    setAnswers(next);
    if (index < total - 1) setIndex(index + 1);
  };
  const submit = async () => {
    setSending(true);
    try {
      const r = await submitTest(scale, answers);
      navigate(`${BASE}/result/${r.id}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setSending(false);
    }
  };

  return (
    <div className="r-page mi-page">
      <NavBar title={s.name} />
      <div className="r-scroll">
        <div
          className="mi-progress"
          role="progressbar"
          aria-label="答题进度"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={answers.filter((a) => a !== undefined).length}
        >
          <i style={{ width: `${(answers.filter((a) => a !== undefined).length / total) * 100}%` }} />
        </div>
        <p className="mi-q-n">
          第 {index + 1} / {total} 题 · 过去两周里，有多少时候受到以下问题困扰？
        </p>
        <h2 className="mi-q">{s.questions[index]}</h2>
        <div className="mi-opts">
          {meta.options.map((o, i) => (
            <button key={o} type="button" className={answers[index] === i ? 'on' : ''} onClick={() => choose(i)}>
              {o}
            </button>
          ))}
        </div>
        <div className="mi-q-nav">
          <Button kind="ghost" disabled={index === 0} onClick={() => setIndex(index - 1)}>
            上一题
          </Button>
          {index < total - 1 ? (
            <Button kind="ghost" disabled={answers[index] === undefined} onClick={() => setIndex(index + 1)}>
              下一题
            </Button>
          ) : (
            <Button disabled={!done} loading={sending} onClick={() => void submit()}>
              看结果
            </Button>
          )}
        </div>
        <p className="mi-note">量表只是筛查，不是诊断；结果只有你自己看得到。</p>
      </div>
    </div>
  );
}
