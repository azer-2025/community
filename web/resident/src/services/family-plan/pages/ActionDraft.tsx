import { ChevronRight, ClipboardList, Plus, Sparkles, Trash2, Utensils } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useResidentToken } from '../../../api/client';
import { Button, NavBar, useLoad } from '../../../components';
import { getMeal, type MealSnapshot } from '../../recipes/meal-api';
import { meals } from '../../recipes/planner';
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
import { cnNow, getIntent, type Intent, prefillDay, shiftDay, validDay } from '../action-intent';
import { BASE } from '../api';
import { MealPicker } from '../MealPanel';
import { type MealChoice, slotFor } from '../meal-model';
import {
  buildScenarioTasks,
  LinkedServicesCard,
  PLAN_SCENARIOS,
  type PlanCategory,
  resolvePlanMeta,
  SCENARIO_MAP,
  savePlanMeta,
} from '../scenarios';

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
  return <LoadDraft key={search.toString()} data={data} />;
}

function LoadDraft({ data }: { data: Context }) {
  const [search] = useSearchParams();
  const from = search.get('from') ?? '';
  const token = useResidentToken();
  const intentKey = search.get('draft') ?? '';
  const requested = search.get('on');
  const selected = validDay(requested) ? prefillDay(requested) : '';
  const manual = search.get('manual') === '1';
  const catParam = search.get('cat');
  const initialCat = catParam && catParam in SCENARIO_MAP ? (catParam as PlanCategory) : undefined;
  const intent = intentKey ? getIntent(intentKey, token) : undefined;

  const recipeId = search.get('recipe');
  const version = Number(search.get('version'));
  const slot = search.get('slot');
  const [pin, refreshPin, pinError] = useLoad(async () => {
    if (recipeId === null) return null;
    if (
      !recipeId ||
      !validDay(requested) ||
      !Number.isSafeInteger(version) ||
      version <= 0 ||
      (slot !== 'breakfast' && slot !== 'lunch' && slot !== 'dinner') ||
      intentKey ||
      from
    )
      throw new Error('菜谱引用不完整，请回智能菜谱重新选择。');
    return getMeal({ recipeId, version, date: requested, slot });
  }, [recipeId, version, requested, slot, intentKey, from]);
  const [source, reload, error] = useLoad(async () => (from ? detail(from) : null), [from]);
  if (source === undefined || error || pin === undefined || pinError)
    return (
      <div className="r-page fa-page">
        <NavBar title="新建行动单" />
        <p role="status" className="fa-hint">
          {error || pinError || '正在读取安排…'}
        </p>
        {error && <Button onClick={reload}>重试</Button>}
        {pinError && (
          <>
            <Button onClick={refreshPin}>重试</Button>
            <Link to="/s/recipes/">返回智能菜谱</Link>
          </>
        )}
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
      key={[from, intentKey, requested, manual, catParam, recipeId, version, slot].join(':')}
      pin={pin ?? undefined}
      data={data}
      copied={copied}
      copiedMeta={source ? resolvePlanMeta(source) : undefined}
      intent={intent}
      initialCat={initialCat}
      selected={selected}
      manual={manual}
    />
  );
}

function Editor({
  data,
  copied,
  copiedMeta,
  pin,
  intent,
  initialCat,
  selected,
  manual,
}: {
  data: Context;
  copied?: DraftState;
  copiedMeta?: { category: PlanCategory; serviceIds: string[] };
  pin?: MealSnapshot;
  intent?: Intent;
  initialCat?: PlanCategory;
  selected: string;
  manual: boolean;
}) {
  const navigate = useNavigate();
  const [category, setCategory] = useState<PlanCategory>(() =>
    pin ? 'meal' : (copiedMeta?.category ?? intent?.category ?? initialCat ?? 'home'),
  );
  const [serviceIds, setServiceIds] = useState<string[]>(() =>
    copiedMeta?.serviceIds
      ? [...copiedMeta.serviceIds]
      : [...SCENARIO_MAP[pin ? 'meal' : (intent?.category ?? initialCat ?? 'home')].defaultServices],
  );
  const isMeal = category === 'meal';
  const scenarioDef = SCENARIO_MAP[category];
  const HeroIcon = scenarioDef.icon;

  const [d, set] = useState<DraftState>(() => {
    if (copied) return copied;
    const cat: PlanCategory = pin ? 'meal' : (intent?.category ?? initialCat ?? 'home');
    const def = SCENARIO_MAP[cat];
    const clock = pin ? { breakfast: '08:00', lunch: '12:00', dinner: '18:00' }[pin.slot] : '';
    const preferred = pin ? `${pin.date}T${clock}` : '';
    const soon = cnNow(Date.now() + 30 * 60_000);
    const at = pin
      ? preferred > cnNow()
        ? preferred
        : pin.date === soon.slice(0, 10) && slotFor(soon) === pin.slot
          ? soon
          : `${shiftDay(cnNow().slice(0, 10), 1)}T${clock}`
      : intent?.at || selected;
    const time = wireTime(at);
    const proposed =
      (intent || pin) && time && Date.parse(time) > Date.now()
        ? cat === 'meal'
          ? deterministicTasks(data.me_id, time)
          : buildScenarioTasks(cat, data.me_id, time)
        : [];
    const tasks = proposed.every((task) => Date.parse(task.due) > Date.now())
      ? proposed.map((task) => ({ ...task, localId: requestId() }))
      : [];
    return {
      title: pin ? `家庭${meals[pin.slot]}` : (intent?.title ?? ''),
      at,
      people: pin?.people ?? intent?.people ?? def.defaultPeople,
      dishes: '',
      shopping: intent && !manual ? def.defaultChecklist.join('\n') : '',
      tasks,
    };
  });
  const [prompt, setPrompt] = useState(intent?.prompt ?? '');
  const [dateField, setDateField] = useState<DateField>();
  const closeDate = () => setDateField(undefined);
  const [linked, setLinked] = useState<MealChoice>();
  const [confirmedMeal, setConfirmedMeal] = useState(pin);
  const [matched, setMatched] = useState(!!pin);
  const [manualMenu, setManualMenu] = useState(!!copied);
  const [recipeConfirmed, setRecipeConfirmed] = useState(false);
  const [stage, setStage] = useState<'prompt' | 'edit' | 'review'>(
    copied || intent || selected || manual || pin ? 'edit' : 'prompt',
  );
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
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
    if (linked) {
      setLinked(undefined);
      patch({ dishes: '', shopping: '' });
    }
    const delta = Date.parse(wireTime(at)) - Date.parse(wireTime(d.at));
    if (Number.isFinite(delta) && delta) {
      patch({
        tasks: d.tasks.map((task) => ({
          ...task,
          due: task.due ? new Date(Date.parse(task.due) + delta).toISOString() : '',
        })),
      });
    }
    patch({ at });
    setRecipeConfirmed(false);
  };
  const chosen = () => {
    const at = wireTime(d.at);
    const people = d.people;
    if (!at || Date.parse(at) <= Date.now()) throw new Error('请选择未来的安排时间（北京时间）。');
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
  const payload = () => {
    const { at, people } = chosen();
    const title = d.title.trim();
    if (!title || !d.tasks.length) throw new Error('请填写名称，并至少添加一项任务。');
    const tasks = d.tasks.map(({ title, assignee_id, due }) => ({ title: title.trim(), assignee_id, due }));
    if (
      tasks.some((t) => !t.title || !t.due || !(Date.parse(t.due) > Date.now() && Date.parse(t.due) <= Date.parse(at)))
    ) {
      throw new Error('每项任务需要名称和未来的截止时间，且不能晚于安排时间。');
    }
    const dishes = isMeal ? lines(d.dishes) : [];
    const shopping = lines(d.shopping);
    if (dishes.length > 30 || shopping.length > 100 || [...dishes, ...shopping].some((item) => item.length > 80))
      throw new Error('每项内容请不超过 80 字，菜单最多 30 项，清单最多 100 项。');
    if (isMeal && (confirmedMeal || matched) && !linked) throw new Error('请先核对菜谱，再确认使用这顿饭。');
    if (isMeal && dishes.length && !recipeConfirmed) throw new Error('请确认菜单和所有用餐人的忌口已经核对。');
    return { title, at, people, dishes, shopping, tasks, meal_choice: isMeal ? linked : undefined };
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
      savePlanMeta(plan.id, { category, serviceIds });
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
        <NavBar title={stage === 'review' ? '确认安排' : '新建安排'} compact />
        <main className="r-scroll fa-wrap">
          {stage !== 'review' && (
            <>
              <section className="fa-maple-hero">
                <span
                  key={category}
                  className={`fps-tile is-${scenarioDef.tone} fps-pop-in`}
                  style={{ width: 64, height: 64, borderRadius: 20 }}
                  aria-hidden="true"
                >
                  <HeroIcon size={30} strokeWidth={2} />
                </span>
                {stage === 'edit' ? (
                  <label className="fa-maple-title">
                    <span className="fa-maple-sr">安排名称</span>
                    <input
                      value={d.title}
                      onChange={(e) => patch({ title: e.target.value })}
                      maxLength={80}
                      placeholder="给这次安排起个名字"
                    />
                  </label>
                ) : (
                  <h2>{scenarioDef.name}</h2>
                )}
                <p className="fa-hint">
                  {stage === 'prompt'
                    ? '选择场景并填写时间，可一键生成默认分工或手动安排。'
                    : intent
                      ? '已按场景预填可编辑的草案，发布前不会通知家人。'
                      : '发布前只有你能看到草案。'}
                </p>
              </section>
              <section className="fps-cat-strip" aria-label="选择安排类型">
                {PLAN_SCENARIOS.map((sc) => {
                  const on = category === sc.id;
                  const Icon = sc.icon;
                  return (
                    <button
                      key={sc.id}
                      type="button"
                      aria-pressed={on}
                      className={`fps-cat-pill${on ? ' is-on' : ''}`}
                      onClick={() => {
                        setCategory(sc.id);
                        setServiceIds([...sc.defaultServices]);
                        if (sc.id !== 'meal') {
                          setLinked(undefined);
                          setMatched(false);
                          setConfirmedMeal(undefined);
                          setRecipeConfirmed(false);
                        }
                      }}
                    >
                      <Icon size={14} strokeWidth={2.2} aria-hidden />
                      {sc.name}
                    </button>
                  );
                })}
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
                    label={isMeal ? '聚餐时间（北京时间）' : '安排时间（北京时间）'}
                    displayLabel={isMeal ? '聚餐时间' : '安排时间'}
                    value={d.at}
                    onOpen={setDateField}
                    select={changeWhen}
                  />
                  <PeopleField
                    value={d.people}
                    change={(count) => {
                      if (linked) {
                        setLinked(undefined);
                        patch({ dishes: '', shopping: '' });
                      }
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
                {stage === 'edit' && intent && isMeal && (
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
                  <p className="fa-hint">时间不完整时已按默认时段预填，请核对后再确认。</p>
                )}
              </div>
            </>
          )}
          {stage === 'edit' && (
            <>
              {isMeal &&
                !manualMenu &&
                (linked ? (
                  <section className="fm-meal">
                    <strong>已确认本餐 · {linked.people} 人</strong>
                    <p>{linked.dishes.join('、')}</p>
                    <button
                      type="button"
                      className="fa-plain"
                      onClick={() => {
                        setLinked(undefined);
                        setRecipeConfirmed(false);
                        patch({ dishes: '', shopping: '' });
                      }}
                    >
                      重新核对
                    </button>
                  </section>
                ) : (
                  <MealPicker
                    key={[d.at, d.people].join(':')}
                    source={confirmedMeal}
                    onMatched={setMatched}
                    at={d.at}
                    people={d.people}
                    onApply={({ choice, shopping, snapshot }) => {
                      setConfirmedMeal(snapshot);
                      setLinked(choice);
                      setRecipeConfirmed(true);
                      setError('');
                      patch({ dishes: choice.dishes.join('\n'), shopping: shopping.join('\n') });
                    }}
                    onManual={() => setManualMenu(true)}
                  />
                ))}
              {isMeal && manualMenu && (
                <details className="fa-maple-fold" ref={menuRef} open>
                  <summary>
                    <Utensils size={17} aria-hidden />
                    <span>菜单与采购</span>
                    <small>手填</small>
                    <ChevronRight size={14} aria-hidden />
                  </summary>
                  <div className="fa-form">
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
              )}
              {!isMeal && (
                <details className="fa-maple-fold" ref={menuRef} open={Boolean(d.shopping)}>
                  <summary>
                    <ClipboardList size={17} aria-hidden />
                    <span>准备清单</span>
                    <small>{lines(d.shopping).length ? `${lines(d.shopping).length} 项` : '选填'}</small>
                    <ChevronRight size={14} aria-hidden />
                  </summary>
                  <div className="fa-form">
                    <label>
                      需要提前准备的物品或事项（每行一项）
                      <textarea
                        value={d.shopping}
                        onChange={(e) => patch({ shopping: e.target.value })}
                        maxLength={1500}
                        placeholder={scenarioDef.defaultChecklist.join('\n') || '例如：医保卡、身份证'}
                      />
                    </label>
                  </div>
                </details>
              )}
              <details className="fa-maple-fold" ref={tasksRef} open>
                <summary>
                  <ClipboardList size={17} aria-hidden />
                  <span>分工</span>
                  <small>{d.tasks.length ? `${d.tasks.length} 项任务` : '至少 1 项'}</small>
                  <ChevronRight size={14} aria-hidden />
                </summary>
                <div className="fa-form">
                  <p className="fa-hint">
                    第一项任务负责人可勾选{isMeal ? '采购清单' : '准备清单'}。自己负责的任务无需邀请。
                  </p>
                  {!d.tasks.length && (
                    <Button
                      kind="ghost"
                      onClick={() => {
                        setError('');
                        try {
                          const list = isMeal
                            ? deterministicTasks(data.me_id, chosen().at)
                            : buildScenarioTasks(category, data.me_id, chosen().at);
                          patch({
                            tasks: list.map((t) => ({
                              ...t,
                              localId: requestId(),
                            })),
                          });
                        } catch (e) {
                          setError((e as Error).message);
                        }
                      }}
                    >
                      填入{scenarioDef.name}常用分工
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
              <LinkedServicesCard
                editable
                title="联动服务（发布后可一键直达）"
                serviceIds={serviceIds}
                onChange={setServiceIds}
                ctx={{ title: d.title || scenarioDef.name, at: d.at, people: d.people, category }}
              />
            </>
          )}
          {stage === 'review' && (
            <section className="fa-form fps-stage-in">
              <h2>{d.title}</h2>
              <p>
                {d.at.replace('T', ' ')} · {d.people} 人（北京时间）
              </p>
              {isMeal && d.dishes && (
                <>
                  <p>{lines(d.dishes).join('、')}</p>
                  <p className="fa-hint">采购：{lines(d.shopping).join('、') || '暂无'}</p>
                </>
              )}
              {!isMeal && d.shopping && <p className="fa-hint">准备清单：{lines(d.shopping).join('、')}</p>}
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
              发布安排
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
