import { type FormEvent, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, DateField, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, dateText, getPlan, today, updatePlan } from '../api';

const MINUTE_OPTIONS = [20, 30, 45, 60, 90];

export default function Edit() {
  const { id = '' } = useParams();
  const [plan, reload, error] = useLoad(() => getPlan(id), [id]);
  return (
    <div className="r-page lp-page">
      <NavBar title="调整学习规划" />
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : !plan ? (
        <Skeleton className="r-card">
          <Sk w="70%" h={24} />
          <Sk w="100%" h={180} style={{ marginTop: 20 }} />
        </Skeleton>
      ) : (
        <EditForm initial={plan} />
      )}
    </div>
  );
}

function EditForm({ initial }: { initial: Awaited<ReturnType<typeof getPlan>> }) {
  const [title, setTitle] = useState(initial.title);
  const [content, setContent] = useState(initial.content);
  const [deadline, setDeadline] = useState(initial.deadline);
  const [minutes, setMinutes] = useState(initial.daily_minutes);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!title.trim() || !content.trim()) {
      toast('请填写计划标题和内容', 'err');
      return;
    }
    setBusy(true);
    try {
      await updatePlan(String(initial.id), {
        title: title.trim(),
        content: content.trim(),
        deadline,
        daily_minutes: minutes,
      });
      toast('学习规划已更新');
      navigate(`${BASE}/${initial.id}`, { replace: true });
    } catch (failure) {
      toast(failure instanceof Error ? failure.message : '保存失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <form id="learning-plan-edit" className="r-scroll lp-scroll" onSubmit={save}>
        <section className="r-card lp-form">
          <label className="lp-label" htmlFor="lp-title">
            计划标题
          </label>
          <input
            id="lp-title"
            className="lp-input"
            maxLength={80}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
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
          <label className="lp-label" htmlFor="lp-content">
            计划内容
          </label>
          <textarea
            id="lp-content"
            className="lp-input"
            rows={16}
            maxLength={4000}
            value={content}
            onChange={(event) => setContent(event.target.value)}
          />
          <p className="lp-summary">
            计划截止 {dateText(deadline)}，每天安排 {minutes} 分钟。
          </p>
        </section>
      </form>
      <div className="lp-actions">
        <Button type="submit" form="learning-plan-edit" block loading={busy}>
          保存调整
        </Button>
      </div>
    </>
  );
}
