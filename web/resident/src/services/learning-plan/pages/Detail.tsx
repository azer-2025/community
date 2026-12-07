import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dateText, deletePlan, getPlan } from '../api';

export default function Detail() {
  const { id = '' } = useParams();
  const [plan, reload, error] = useLoad(() => getPlan(id), [id]);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  const remove = async () => {
    if (!plan || !window.confirm(`删除「${plan.title}」？`)) return;
    setBusy(true);
    try {
      await deletePlan(id);
      toast('学习规划已删除');
      navigate(BASE, { replace: true });
    } catch (failure) {
      toast(failure instanceof Error ? failure.message : '删除失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page lp-page">
      <NavBar title="学习规划" />
      <div className="r-scroll lp-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !plan ? (
          <Skeleton className="r-card">
            <Sk w="72%" h={26} />
            <Sk w="100%" h={160} style={{ marginTop: 22 }} />
          </Skeleton>
        ) : (
          <>
            <article className="r-card lp-detail-head">
              <div>
                <Emoji e="🎯" size={24} tile={46} color="#3370ff" />
                <span>
                  <b>
                    {plan.child_name} · {plan.grade}
                  </b>
                  <small>截止 {dateText(plan.deadline)}</small>
                </span>
                <Pill tone="blue">{plan.daily_minutes} 分钟/天</Pill>
              </div>
              <h1>{plan.title}</h1>
              <p className="lp-goal">目标：{plan.goal}</p>
            </article>
            <article className="r-card lp-content">
              <h2>计划安排</h2>
              <p>{plan.content}</p>
            </article>
            <p className="lp-note">计划由 AI 生成，可随时根据孩子情况调整。</p>
          </>
        )}
      </div>
      {plan && !error && (
        <div className="lp-actions">
          <Button kind="danger" loading={busy} onClick={remove}>
            删除
          </Button>
          <Button onClick={() => navigate(`${BASE}/${id}/edit`)}>调整计划</Button>
        </div>
      )}
    </div>
  );
}
