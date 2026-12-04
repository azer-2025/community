import { Sparkles } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Button,
  DateField,
  Emoji,
  Empty,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, dateText, generatePlan, getChildren, today } from '../api';

const MINUTE_OPTIONS = [20, 30, 45, 60, 90];

export default function NewPlan() {
  const [children, reload, error] = useLoad(getChildren);
  const [childId, setChildId] = useState<number>();
  const [goal, setGoal] = useState('');
  const [deadline, setDeadline] = useState(() => {
    const date = new Date(Date.now() + 28 * 86400_000 + 8 * 3600_000);
    return date.toISOString().slice(0, 10);
  });
  const [minutes, setMinutes] = useState(30);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();
  const selectedChild = childId ?? children?.[0]?.id;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedChild || !goal.trim()) {
      toast('请选择孩子并填写学习目标', 'err');
      return;
    }
    setBusy(true);
    try {
      const plan = await generatePlan({
        child_id: selectedChild,
        goal: goal.trim(),
        deadline,
        daily_minutes: minutes,
      });
      toast('学习规划已生成');
      navigate(`${BASE}/${plan.id}`, { replace: true });
    } catch (failure) {
      toast(failure instanceof Error ? failure.message : '规划没有生成出来，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page lp-page">
      <NavBar title="生成学习规划" />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !children ? (
        <Skeleton className="r-card">
          <Sk w="100%" h={44} />
          <Sk w="100%" h={140} style={{ marginTop: 18 }} />
        </Skeleton>
      ) : children.length === 0 ? (
        <Empty>
          <Emoji e="🎒" size={30} tile={60} color="#3370ff" />
          <p>还没有儿童档案</p>
          <small>先建立孩子的学习档案，再生成学习规划。</small>
          <Link className="r-btn primary" to="/s/study/new">
            建立儿童档案
          </Link>
        </Empty>
      ) : (
        <>
          <form id="learning-plan-form" className="r-scroll lp-scroll" onSubmit={submit}>
            <div className="r-card lp-intro">
              <Emoji e="✨" size={23} tile={44} color="#3370ff" />
              <span>
                <b>按目标和时间安排</b>
                <small>生成后可以自己修改内容、期限和每天时长。</small>
              </span>
            </div>
            <section className="r-card lp-form">
              <span className="lp-label">选择孩子</span>
              <div className="lp-chips">
                {children.map((child) => (
                  <button
                    key={child.id}
                    type="button"
                    aria-pressed={selectedChild === child.id}
                    onClick={() => setChildId(child.id)}
                  >
                    {child.nickname} · {child.grade}
                  </button>
                ))}
              </div>
              <label className="lp-label" htmlFor="lp-goal">
                学习目标
              </label>
              <textarea
                id="lp-goal"
                className="lp-input"
                rows={5}
                maxLength={500}
                value={goal}
                placeholder="如：提高英语阅读理解，每天坚持复习单词"
                onChange={(event) => setGoal(event.target.value)}
              />
              <span className="lp-label">计划期限</span>
              <DateField ariaLabel="计划期限" value={deadline} min={today()} onChange={setDeadline} />
              <span className="lp-label">每天可用时间</span>
              <div className="lp-chips">
                {MINUTE_OPTIONS.map((value) => (
                  <button key={value} type="button" aria-pressed={minutes === value} onClick={() => setMinutes(value)}>
                    {value} 分钟
                  </button>
                ))}
              </div>
              <p className="lp-summary">
                计划截止 {dateText(deadline)}，每天安排 {minutes} 分钟。
              </p>
            </section>
          </form>
          <div className="lp-actions">
            <Button type="submit" form="learning-plan-form" block loading={busy}>
              <Sparkles size={19} />
              {busy ? '正在生成…' : '生成学习规划'}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
