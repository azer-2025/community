import { type FormEvent, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, SourceBadge, useLoad, useToast } from '../../../components';
import { consumePlanDraft, setEntitySource } from '../../../lib/link-bus';
import { BASE, createPlan, type FamilyPlan, getPlan, isFamilyPlanDemo, requestKey, today, updatePlan } from '../api';

export default function Form() {
  const { id } = useParams();
  return id ? <EditForm id={id} /> : <CreateForm />;
}

function CreateForm() {
  return (
    <div className="r-page fp-page">
      <NavBar title="新建计划" />
      <PlanForm source={null} />
    </div>
  );
}

function EditForm({ id }: { id: string }) {
  const [plan, reload, error] = useLoad(() => getPlan(id), [id]);
  return (
    <div className="r-page fp-page">
      <NavBar title="编辑计划" />
      {error ? <ErrorState message={error} onRetry={reload} /> : !plan ? <FormSkeleton /> : <PlanForm source={plan} />}
    </div>
  );
}

function PlanForm({ source }: { source: FamilyPlan | null }) {
  const [draft] = useState(() => (source ? null : consumePlanDraft()));
  const [planOn, setPlanOn] = useState(source?.plan_on ?? draft?.planOn ?? today());
  const [title, setTitle] = useState(source?.title ?? draft?.title ?? '');
  const [content, setContent] = useState(source?.content ?? draft?.content ?? '');
  const [key] = useState(requestKey);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const body = { plan_on: planOn, title: title.trim(), content: content.trim() };
    if (!body.plan_on || !body.title || !body.content) {
      toast('请填写计划日期、标题和内容', 'err');
      return;
    }
    setBusy(true);
    try {
      const saved = source
        ? await updatePlan(String(source.id), body)
        : await createPlan({ ...body, request_key: key });
      if (!source && draft?.source) setEntitySource(`fp:${saved.id}`, draft.source);
      toast(source ? '计划已更新' : '计划已创建');
      navigate(`${BASE}/${saved.id}`, { replace: true });
    } catch (error) {
      toast(error instanceof Error ? error.message : '保存失败，请重试', 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <form id="family-plan-form" className="r-scroll fp-scroll" onSubmit={save}>
        {draft?.source && (
          <div style={{ margin: '10px 16px 0' }}>
            <SourceBadge {...draft.source} />
          </div>
        )}
        <div className="r-card fp-form-intro">
          <Emoji e="📝" size={23} tile={44} color="#5856d6" />
          <span>
            <b>{source ? '调整这次安排' : '记下要一起做的事'}</b>
            <small>{isFamilyPlanDemo() ? '写清日期和内容。' : '写清日期和内容，同住的家人可以一起查看。'}</small>
          </span>
        </div>
        <div className="r-card fp-form">
          <label htmlFor="fp-date">计划日期</label>
          <input
            id="fp-date"
            className="fp-input"
            type="date"
            min="1900-01-01"
            max="2100-12-31"
            required
            value={planOn}
            onChange={(event) => setPlanOn(event.target.value)}
          />
          <label htmlFor="fp-title">标题</label>
          <input
            id="fp-title"
            className="fp-input"
            maxLength={60}
            value={title}
            placeholder="如：周末陪爸妈"
            onChange={(event) => setTitle(event.target.value)}
          />
          <label htmlFor="fp-content">计划内容</label>
          <textarea
            id="fp-content"
            className="fp-input"
            rows={8}
            maxLength={2000}
            value={content}
            placeholder="写下要一起做的事、时间和要注意的安排"
            onChange={(event) => setContent(event.target.value)}
          />
          <small className="fp-form-note">
            {isFamilyPlanDemo() ? '本机演示：保存后不会同步给家人。' : '同一房屋、同一住户组的家人可以共同查看和维护。'}
          </small>
        </div>
      </form>
      <div className="fp-actions">
        <Button block type="submit" form="family-plan-form" loading={busy}>
          保存计划
        </Button>
      </div>
    </>
  );
}

function FormSkeleton() {
  return (
    <Skeleton className="r-card fp-form">
      <Sk w="30%" h={16} />
      <Sk w="100%" h={46} style={{ marginTop: 8 }} />
      <Sk w="30%" h={16} style={{ marginTop: 22 }} />
      <Sk w="100%" h={46} style={{ marginTop: 8 }} />
      <Sk w="30%" h={16} style={{ marginTop: 22 }} />
      <Sk w="100%" h={180} style={{ marginTop: 8 }} />
    </Skeleton>
  );
}
