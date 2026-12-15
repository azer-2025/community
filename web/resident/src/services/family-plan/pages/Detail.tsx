import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dateText, deletePlan, getPlan, isFamilyPlanDemo, saveDemoTasks, today } from '../api';
import { IosCheck } from '../FamilyControls';
import { draftTasks, type PlanTask } from '../tasks';

export default function Detail() {
  const { id = '' } = useParams();
  const [plan, reload, error] = useLoad(() => getPlan(id), [id]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PlanTask[] | undefined>();
  const navigate = useNavigate();
  const toast = useToast();
  const past = plan ? plan.plan_on < today() : false;
  const tasks = plan?.tasks ?? [];
  const done = tasks.filter((task) => task.done).length;
  const saveTasks = (next: PlanTask[]) => {
    try {
      saveDemoTasks(id, next);
      setPreview(undefined);
      reload();
    } catch (failure) {
      toast(failure instanceof Error ? failure.message : '保存待办失败，请重试', 'err');
    }
  };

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
          <article className="r-card fp-detail-card" aria-labelledby="fp-plan-title">
            <div className="fp-detail-head">
              <h2 id="fp-plan-title">{plan.title}</h2>
              <span className="fp-detail-state" data-past={past}>
                {tasks.length > 0 && done === tasks.length ? '已完成' : past ? '已过日期' : '待安排'}
              </span>
            </div>
            <div className="fp-detail-date">
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <rect x="3" y="5" width="18" height="16" rx="3" />
                <path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2" />
              </svg>
              <time dateTime={plan.plan_on}>{dateText(plan.plan_on)}</time>
            </div>
            <p className="fp-detail-content">{plan.content}</p>
            {isFamilyPlanDemo() && (
              <section aria-label="本机待办清单">
                <h3>待办 {tasks.length > 0 ? `${done}/${tasks.length}` : ''}</h3>
                <p className="fp-detail-meta">仅本机演示。按换行和分号拆分，可确认后逐条勾选。</p>
                {preview ? (
                  <>
                    <ol>
                      {preview.map((task) => (
                        <li key={task.title}>{task.title}</li>
                      ))}
                    </ol>
                    <Button kind="ghost" onClick={() => setPreview(undefined)}>
                      取消
                    </Button>
                    <Button disabled={!preview.length} onClick={() => saveTasks(preview)}>
                      确认待办
                    </Button>
                  </>
                ) : (
                  <>
                    {tasks.map((task) => (
                      <IosCheck
                        key={task.title}
                        checked={task.done}
                        tone="blue"
                        onChange={(checked) =>
                          saveTasks(tasks.map((row) => (row.title === task.title ? { ...row, done: checked } : row)))
                        }
                      >
                        {task.title}
                      </IosCheck>
                    ))}
                    <Button kind="ghost" onClick={() => setPreview(draftTasks(plan.content, tasks))}>
                      {tasks.length > 0 ? '按内容更新待办' : '从内容拆分待办'}
                    </Button>
                  </>
                )}
              </section>
            )}
            <footer className="fp-detail-meta">
              最后更新{' '}
              <time dateTime={plan.updated_at}>
                {new Date(plan.updated_at).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })}
              </time>
            </footer>
          </article>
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
