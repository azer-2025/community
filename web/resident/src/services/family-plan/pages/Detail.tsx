import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dateText, deletePlan, getPlan, today } from '../api';

export default function Detail() {
  const { id = '' } = useParams();
  const [plan, reload, error] = useLoad(() => getPlan(id), [id]);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  const remove = async () => {
    if (!plan || !window.confirm(`删除计划「${plan.title}」？`)) return;
    setBusy(true);
    try {
      await deletePlan(id);
      toast('计划已删除');
      navigate(BASE, { replace: true });
    } catch (failure) {
      toast(failure instanceof Error ? failure.message : '删除失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page fp-page">
      <NavBar title="计划详情" />
      <div className="r-scroll fp-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !plan ? (
          <DetailSkeleton />
        ) : (
          <>
            <article className="r-card fp-detail-card">
              <div className="fp-detail-head">
                <Emoji e="📅" size={23} tile={44} color="#5856d6" />
                <span className="fp-detail-date">
                  <b>{dateText(plan.plan_on)}</b>
                  <Pill tone={plan.plan_on < today() ? 'gray' : 'blue'}>
                    {plan.plan_on < today() ? '已过日期' : '待安排'}
                  </Pill>
                </span>
              </div>
              <h1>{plan.title}</h1>
              <p>{plan.content}</p>
            </article>
            <p className="fp-note">
              最后更新 {new Date(plan.updated_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })}
            </p>
          </>
        )}
      </div>
      {plan && !error && (
        <div className="fp-actions">
          <Button kind="danger" loading={busy} onClick={remove}>
            删除
          </Button>
          <Button onClick={() => navigate(`${BASE}/${id}/edit`)}>编辑计划</Button>
        </div>
      )}
    </div>
  );
}

function DetailSkeleton() {
  return (
    <Skeleton className="r-card fp-detail-card">
      <Sk w="48%" h={16} />
      <Sk w="85%" h={30} style={{ marginTop: 16 }} />
      <Sk w="100%" h={16} style={{ marginTop: 28 }} />
      <Sk w="92%" h={16} style={{ marginTop: 10 }} />
    </Skeleton>
  );
}
