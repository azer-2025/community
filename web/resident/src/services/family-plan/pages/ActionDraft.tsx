import { ChevronRight, ClipboardList, Plus, Sparkles, Trash2, Utensils } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useResidentToken } from '../../../api/client';
import { Button, useLoad } from '../../../components';
import { foods } from '../../recipes/cookbook';
import { arrange, groceries } from '../../recipes/planner';
import { type DateField, DateFieldButton, DateTimeEditor, MemberField, PeopleField } from '../ActionControls';
import ActionSheet from '../ActionSheet';
import {
  type Context,
  detail,
  deterministicTasks,
  type Input,
  inputTime,
  memberName,
  publish,
  requestId,
  suggest,
  wireTime,
} from '../action-api';
import { getIntent, type Intent, prefillDay, validDay } from '../action-intent';
import { BASE } from '../api';
import { NavBar } from '../FamilyNavBar';

type DraftState = {
  title: string;
  at: string;
  people: number;
  dishes: string;
  shopping: string;
  tasks: (Input['tasks'][number] & { localId: string })[];
};
const lines = (text: string) => [
  ...new Set(
    text
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean),
  ),
];

export default function Draft({ data }: { data: Context }) {
  const [search] = useSearchParams();
  const from = search.get('from') ?? '';
  const token = useResidentToken();
  const intentKey = search.get('draft') ?? '';
  const requested = search.get('on');
  const selected = validDay(requested) ? prefillDay(requested) : '';
  const manual = search.get('manual') === '1';
  const intent = intentKey ? getIntent(intentKey, token) : undefined;

  const [source, reload, error] = useLoad(async () => (from ? detail(from) : null), [from]);
  if (source === undefined || error)
    return (
      <div className="r-page fa-page">
        <NavBar title="新建行动单" />
        <p role="status" className="fa-hint">
          {error || '正在查看可复用的安排…'}
        </p>
        {error && <Button onClick={reload}>重试</Button>}
      </div>
    );
  const copied: DraftState | undefined = source
    ? {
        title: source.title,
        at: '',
        people: source.people,
        dishes: source.dishes.join('\n'),
        shopping: source.shopping.join('\n'),
        tasks: source.tasks.map((t) => ({ title: t.title, assignee_id: data.me_id, due: '', localId: t.id })),
      }
    : undefined;
  return (
    <Editor
      key={[from, intentKey, requested, manual].join(':')}
      data={data}
      copied={copied}
      intent={intent}
      selected={selected}
      manual={manual}
    />
  );
}

function Editor({
  data,
  copied,
  intent,
  selected,
  manual,
}: {
  data: Context;
  copied?: DraftState;
  intent?: Intent;
  selected: string;
  manual: boolean;
}) {
  const navigate = useNavigate();
  const [d, set] = useState<DraftState>(() => {
    if (copied) return copied;
    const at = intent?.at || selected;
    const time = wireTime(at);
    const proposed = intent && time && Date.parse(time) > Date.now() ? deterministicTasks(data.me_id, time) : [];
    const tasks = proposed.every((task) => Date.parse(task.due) > Date.now())
      ? proposed.map((task) => ({ ...task, localId: requestId() }))
      : [];
    return { title: intent?.title ?? '', at, people: intent?.people ?? 4, dishes: '', shopping: '', tasks };
  });
  const [prompt, setPrompt] = useState(intent?.prompt ?? '');
  const [dateField, setDateField] = useState<DateField>();
  const closeDate = () => setDateField(undefined);
  const [diet, setDiet] = useState('');
  const [recipeConfirmed, setRecipeConfirmed] = useState(false);
  const [stage, setStage] = useState<'prompt' | 'edit' | 'review'>(
    copied || intent || selected || manual ? 'edit' : 'prompt',
  );
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [availableDiet, setAvailableDiet] = useState(false);
  const [recipeQuantity, setRecipeQuantity] = useState(0);
  const menuRef = useRef<HTMLDetailsElement>(null);
  const tasksRef = useRef<HTMLDetailsElement>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);
  const submission = useRef({ body: '', key: '' });
  const patch = (value: Partial<DraftState>) => set((before) => ({ ...before, ...value }));
  const updateTask = (idx: number, value: Partial<Input['tasks'][number]>) =>
    set((before) => ({ ...before, tasks: before.tasks.map((t, i) => (i === idx ? { ...t, ...value } : t)) }));
  const changeWhen = (at: string) => {
    patch({ at });
    setRecipeConfirmed(false);
  };
  const chosen = () => {
    const at = wireTime(d.at);
    const people = d.people;
    if (!at || Date.parse(at) <= Date.now()) throw new Error('请选择未来的聚餐时间（北京时间）。');
    if (!Number.isInteger(people) || people < 1 || people > 30) throw new Error('人数需要在 1 到 30 之间。');
    return { at, people };
  };
  const ai = async () => {
    setError('');
    setNotice('');
    try {
      const { at, people } = chosen();
      if (!prompt.trim()) throw new Error('先写一句想办什么。');
      setBusy('ai');
      const suggestion = await suggest({ prompt: prompt.trim(), at, people, mode: 'draft' });
      patch({
        title: suggestion.title,
        tasks: suggestion.tasks.map((t) => ({ ...t, assignee_id: data.me_id, localId: requestId() })),
      });
      setNotice(suggestion.advice ? `AI 建议：${suggestion.advice}` : 'AI 已生成草案，未发送任何邀请。');
      setStage('edit');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const recipe = () => {
    setError('');
    setNotice('');
    try {
      const { people } = chosen();
      if (!availableDiet) throw new Error('先确认已核对所有用餐人的忌口。');
      const result = arrange({
        members: [],
        extra: diet,
        fridge: [],
        date: d.at.slice(0, 10),
        period: 'day',
        variant: 0,
        single: true,
      });
      if (result.error || !result.days[0]) throw new Error(result.error || '没有可用的菜谱。');
      const day = result.days[0];
      const shopping = groceries({ ...day, breakfast: [], lunch: [] }, people)
        .map(([food, quantity]) => `${foods[food][0]} · ${quantity} 克`)
        .join('\n');
      patch({ dishes: day.dinner.map((dish) => dish.name).join('\n'), shopping });
      setRecipeQuantity(people);
      setRecipeConfirmed(false);
      setNotice('已从智能菜谱填入晚餐和采购清单。请核对后再确认。');
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const payload = () => {
    const { at, people } = chosen();
    const title = d.title.trim();
    if (!title || !d.tasks.length) throw new Error('请填写名称，并至少添加一项任务。');
    const tasks = d.tasks.map(({ title, assignee_id, due }) => ({ title: title.trim(), assignee_id, due }));
    if (
      tasks.some((t) => !t.title || !t.due || !(Date.parse(t.due) > Date.now() && Date.parse(t.due) <= Date.parse(at)))
    ) {
      throw new Error('每项任务需要名称和未来的截止时间，且不能晚于聚餐。');
    }
    const dishes = lines(d.dishes);
    const shopping = lines(d.shopping);
    if (dishes.length > 30 || shopping.length > 100 || [...dishes, ...shopping].some((item) => item.length > 80))
      throw new Error('每项菜名或食材请不超过 80 字，菜单最多 30 项，采购最多 100 项。');
    if (recipeQuantity && shopping.length && recipeQuantity !== people)
      throw new Error('人数有变，请重新生成菜谱，核对新的采购量。');
    if (dishes.length && !recipeConfirmed) throw new Error('请确认菜单和所有用餐人的忌口已经核对。');
    return { title, at, people, dishes, shopping, tasks };
  };
  const check = () => {
    setError('');
    try {
      payload();
      setStage('review');
    } catch (e) {
      const message = (e as Error).message;
      if (/菜单|菜谱|采购|忌口|菜名|食材/u.test(message) && menuRef.current) menuRef.current.open = true;
      if (/任务|分工|负责人/u.test(message) && tasksRef.current) tasksRef.current.open = true;
      setError(message);
    }
  };
  const send = async () => {
    if (busy) return;
    setError('');
    try {
      const input = payload();
      const body = JSON.stringify(input);
      if (submission.current.body !== body) submission.current = { body, key: requestId() };
      setBusy('publish');
      const plan = await publish(input, submission.current.key);
      navigate(`${BASE}/action/${encodeURIComponent(plan.id)}`, { replace: true });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      <div className="r-page fa-page fa-maple-page fa-maple-draft" inert={!!dateField}>
        <NavBar title={stage === 'review' ? '确认行动单' : '新建行动单'} compact />
        <main className="r-scroll fa-wrap">
          {stage !== 'review' && (
            <>
              <section className="fa-maple-hero">
                <span className="fa-maple-medallion">
                  <Utensils size={32} aria-hidden />
                </span>
                {stage === 'edit' ? (
                  <label className="fa-maple-title">
                    <span className="fa-maple-sr">行动单名称</span>
                    <input
                      value={d.title}
                      onChange={(e) => patch({ title: e.target.value })}
                      maxLength={80}
                      placeholder="给这次安排起个名字"
                    />
                  </label>
                ) : (
                  <h2>家庭聚餐</h2>
                )}
                <p className="fa-hint">
                  {stage === 'prompt'
                    ? '填写时间和人数，可用 AI 拆分任务，也可以手动安排。'
                    : intent
                      ? '按一句话预填了可编辑的草案，未调用 AI，也未发邀请。'
                      : '发布前只有你能看到草案。'}
                </p>
              </section>
              <div className="fa-form">
                {stage === 'prompt' && (
                  <label>
                    一句话说需求
                    <textarea
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      maxLength={240}
                      placeholder="比如：周六家庭聚餐，想早点买菜，给备菜留够时间"
                    />
                  </label>
                )}
                <div className="fa-form-pair">
                  <DateFieldButton
                    label="聚餐时间（北京时间）"
                    displayLabel="聚餐时间"
                    value={d.at}
                    onOpen={setDateField}
                    select={changeWhen}
                  />
                  <PeopleField
                    value={d.people}
                    change={(count) => {
                      patch({ people: count });
                      setRecipeConfirmed(false);
                    }}
                  />
                </div>
                {stage === 'prompt' && (
                  <p className="fa-hint">
                    点 AI 才会提交这句话、时间和人数给配置的 AI 服务。请勿输入姓名、地址和健康资料。
                  </p>
                )}
                {stage === 'edit' && intent && (
                  <details className="fa-maple-fold">
                    <summary>
                      <Sparkles size={17} aria-hidden /> <span>查看并修改原句</span>
                      <small>AI 草案</small>
                      <ChevronRight size={14} aria-hidden />
                    </summary>
                    <div className="fa-form">
                      <label>
                        原始一句话
                        <textarea value={prompt} maxLength={240} onChange={(event) => setPrompt(event.target.value)} />
                      </label>
                      <p className="fa-hint">
                        这份草案只做了规则预填。点 AI 才会发送原句、时间和人数，并替换草案标题和任务；请勿输入隐私。
                      </p>
                      <Button kind="ghost" loading={busy === 'ai'} onClick={() => void ai()}>
                        <Sparkles size={16} aria-hidden /> AI 拟草案
                      </Button>
                    </div>
                  </details>
                )}
                {stage === 'edit' && intent && !intent.at && (
                  <p className="fa-hint">原句没有明确的未来时间，请选择聚餐时间。</p>
                )}
                {stage === 'edit' && intent && !intent.people && (
                  <p className="fa-hint">原句未明确人数，请核对当前人数。</p>
                )}
                {stage === 'edit' && intent?.defaultTime && (
                  <p className="fa-hint">时间不完整时按晚餐预填，请核对后再确认。</p>
                )}
              </div>
            </>
          )}
          {stage === 'edit' && (
            <>
              <details className="fa-maple-fold" ref={menuRef}>
                <summary>
                  <Utensils size={17} aria-hidden />
                  <span>菜单与采购</span>
                  <small>
                    {lines(d.dishes).length || lines(d.shopping).length
                      ? `${lines(d.dishes).length} 道菜 · ${lines(d.shopping).length} 项`
                      : '可选'}
                  </small>
                  <ChevronRight size={14} aria-hidden />
                </summary>
                <div className="fa-form">
                  <label>
                    本次忌口（用顿号分隔）
                    <input
                      value={diet}
                      onChange={(e) => {
                        setDiet(e.target.value);
                        setAvailableDiet(false);
                        setRecipeConfirmed(false);
                      }}
                      maxLength={150}
                      placeholder="比如：虾、花生；无忌口可留空"
                    />
                  </label>
                  <label className="fa-check">
                    <input
                      type="checkbox"
                      checked={availableDiet}
                      onChange={(e) => setAvailableDiet(e.target.checked)}
                    />{' '}
                    已核对所有用餐人本次忌口
                  </label>
                  <Button kind="ghost" onClick={recipe}>
                    用智能菜谱生成晚餐
                  </Button>
                  <label>
                    菜单（每行一项）
                    <textarea
                      value={d.dishes}
                      onChange={(e) => {
                        patch({ dishes: e.target.value });
                        setRecipeConfirmed(false);
                      }}
                      maxLength={1200}
                    />
                  </label>
                  <label>
                    采购清单（每行一项）
                    <textarea
                      value={d.shopping}
                      onChange={(e) => {
                        patch({ shopping: e.target.value });
                        setRecipeConfirmed(false);
                      }}
                      maxLength={1500}
                    />
                  </label>
                  <label className="fa-check">
                    <input
                      type="checkbox"
                      checked={recipeConfirmed}
                      onChange={(e) => setRecipeConfirmed(e.target.checked)}
                    />{' '}
                    已确认这份菜单及忌口
                  </label>
                  <Link className="fa-text-link" to="/s/recipes/">
                    打开智能菜谱
                  </Link>
                </div>
              </details>
              <details className="fa-maple-fold" ref={tasksRef}>
                <summary>
                  <ClipboardList size={17} aria-hidden />
                  <span>分工</span>
                  <small>{d.tasks.length ? `${d.tasks.length} 项任务` : '至少 1 项'}</small>
                  <ChevronRight size={14} aria-hidden />
                </summary>
                <div className="fa-form">
                  <p className="fa-hint">第一项任务负责人可勾选采购清单。自己负责的任务无需邀请。</p>
                  {!d.tasks.length && (
                    <Button
                      kind="ghost"
                      onClick={() => {
                        setError('');
                        try {
                          patch({
                            tasks: deterministicTasks(data.me_id, chosen().at).map((t) => ({
                              ...t,
                              localId: requestId(),
                            })),
                          });
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      填入常用分工
                    </Button>
                  )}
                  {d.tasks.map((t, i) => (
                    <fieldset className="fa-task-editor" key={t.localId}>
                      <legend>任务 {i + 1}</legend>
                      <label>
                        做什么
                        <input
                          value={t.title}
                          onChange={(e) => updateTask(i, { title: e.target.value })}
                          maxLength={80}
                        />
                      </label>
                      <MemberField
                        label="谁来做"
                        value={t.assignee_id}
                        change={(id) => updateTask(i, { assignee_id: id })}
                        data={data}
                      />
                      <DateFieldButton
                        label="什么时候前完成"
                        value={inputTime(t.due)}
                        max={d.at || undefined}
                        onOpen={setDateField}
                        select={(value) => updateTask(i, { due: wireTime(value) })}
                      />
                      <Button
                        kind="ghost"
                        onClick={() => patch({ tasks: d.tasks.filter((_, idx) => i !== idx) })}
                        aria-label={`删除任务 ${i + 1}`}
                      >
                        <Trash2 size={17} aria-hidden /> 删除
                      </Button>
                    </fieldset>
                  ))}
                  {d.tasks.length < 12 && (
                    <Button
                      kind="ghost"
                      onClick={() =>
                        patch({
                          tasks: [...d.tasks, { title: '', assignee_id: data.me_id, due: '', localId: requestId() }],
                        })
                      }
                    >
                      <Plus size={17} aria-hidden /> 添加任务
                    </Button>
                  )}
                </div>
              </details>
            </>
          )}
          {stage === 'review' && (
            <section className="fa-form">
              <h2>{d.title}</h2>
              <p>
                {d.at.replace('T', ' ')} · {d.people} 人（北京时间）
              </p>
              {d.tasks.map((t) => (
                <p key={t.localId}>
                  {memberName(data, t.assignee_id)} · {t.title} · {inputTime(t.due).replace('T', ' ')} 前
                </p>
              ))}
              <p className="fa-hint">发布后，被分工的家人可在家庭规划中看到并回应。不会发短信，也不会替家人接单。</p>
              <Button kind="ghost" disabled={!!busy} onClick={() => setStage('edit')}>
                返回修改
              </Button>
            </section>
          )}
          {error && (
            <p ref={errorRef} tabIndex={-1} role="alert" className="fa-message fa-error">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="fa-message">
              {notice}
            </p>
          )}
        </main>
        <div className="fa-bottom">
          {stage === 'prompt' && (
            <>
              <Button
                kind="ghost"
                onClick={() => {
                  setError('');
                  setStage('edit');
                }}
                disabled={!!busy}
              >
                手动规划
              </Button>
              <Button loading={busy === 'ai'} onClick={() => void ai()}>
                <Sparkles size={18} aria-hidden /> AI 拟草案
              </Button>
            </>
          )}
          {stage === 'edit' && (
            <Button block onClick={check} disabled={!!busy}>
              核对并确认
            </Button>
          )}
          {stage === 'review' && (
            <Button block loading={busy === 'publish'} onClick={() => void send()}>
              发布行动单
            </Button>
          )}
        </div>
      </div>
      {dateField && (
        <ActionSheet title={dateField.label} maple returnFocus={() => dateField.trigger} onClose={closeDate}>
          <DateTimeEditor field={dateField} onBack={closeDate} />
        </ActionSheet>
      )}
    </>
  );
}
