import {
  Calendar,
  Check,
  ChevronRight,
  ChevronsUpDown,
  ClipboardList,
  Plus,
  Sparkles,
  Trash2,
  UserCheck,
  UserRound,
  Utensils,
} from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useResidentToken } from '../../../api/client';
import { AppleChipGroup, AppleDisclosure, Button, ErrorState, NavBar, useLoad } from '../../../components';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
import { getMeal, type MealSnapshot } from '../../recipes/meal-api';
import { meals } from '../../recipes/planner';
import { type DateField, DateFieldButton, DateTimeEditor, PeopleField } from '../ActionControls';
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
import { FamilyPlanSkeleton } from '../FamilyPlanSkeleton';
import { MealPicker } from '../MealPanel';
import { type MealChoice, slotFor } from '../meal-model';
import {
  buildScenarioTasks,
  inferCategory,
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

const SCENARIO_IDEAS: Record<PlanCategory, readonly { label: string; text: string }[]> = {
  meal: [
    { label: '周末家庭聚餐', text: '周六晚上六点，四个人在家聚餐，提前安排买菜和备菜。' },
    { label: '老人清淡家常菜', text: '明天中午在家做三菜一汤，口味清淡少油，适合老人吃。' },
    { label: '朋友来做客', text: '周日晚上五个人在家吃火锅，提前备好食材和饮料。' },
  ],
  health: [
    { label: '陪家人医院复查', text: '明天上午九点陪家人去医院复查，提醒带好医保卡、病历和常用药。' },
    { label: '年度体检安排', text: '周六早上去体检中心体检，前一天晚上十点后提醒空腹。' },
    { label: '配药与量血压', text: '下午顺路去社区卫生站配降压药，晚上给父母测一次血压。' },
  ],
  trip: [
    { label: '周末近郊踏青', text: '周日上午九点一家人去公园踏青，提前准备防晒、水杯和零食。' },
    { label: '车站接送家人', text: '明天下午三点去高铁站接父母回家，提前确认车次和停车位置。' },
    { label: '周边短途自驾', text: '周六早上出发短途自驾游，提前检查证件、充电宝和路线。' },
  ],
  home: [
    { label: '周末大采买', text: '周六上午十点去超市采买本周食材和日用品，顺便核对家里库存。' },
    { label: '补充日用品', text: '家里纸巾、洗衣液和垃圾袋快用完了，今晚顺路补齐日用品。' },
    { label: '大扫除与顺路取件', text: '周日下午全家一起整理客厅厨房，顺路把驿站的快递都取回来。' },
  ],
  kids: [
    { label: '晚间作业与错题', text: '今晚七点陪孩子完成数学和语文作业，复习本周错题并练口语。' },
    { label: '周末阅读与兴趣班', text: '周六上午送孩子上兴趣班，下午在家安排一小时亲子阅读。' },
    { label: '考前复习计划', text: '这周末帮孩子梳理单元知识点，做一套模拟练习并查漏补缺。' },
  ],
  life: [
    { label: '家人生日庆祝', text: '周六晚上七点给家人过生日，提前预订蛋糕、准备礼物并拍照留念。' },
    { label: '结婚纪念日晚餐', text: '周五晚上安排纪念日家庭聚餐，提前准备鲜花和手写贺卡。' },
    { label: '节日家庭合影', text: '周末一家人穿亲子装拍家庭合影，顺便整理相册做成回忆录。' },
  ],
};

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
      <div className="r-page fa-page fa-maple">
        <NavBar title="新建行动单" />
        <div className="r-scroll">
          {error || pinError ? (
            <ErrorState
              title="这份安排暂时打不开"
              message={error || pinError || ''}
              onRetry={pinError ? refreshPin : reload}
              secondary={
                pinError ? (
                  <Link to="/s/recipes/" className="r-state-secondary">
                    返回智能菜谱
                  </Link>
                ) : undefined
              }
            />
          ) : (
            <FamilyPlanSkeleton variant="draft" />
          )}
        </div>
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
  const inferredIntentCat = intent ? inferCategory(`${intent.title ?? ''} ${intent.prompt ?? ''}`) : undefined;
  const resolvedInitCat: PlanCategory = pin
    ? 'meal'
    : (copiedMeta?.category ??
      (intent?.category && intent.category !== 'meal' ? intent.category : undefined) ??
      inferredIntentCat ??
      initialCat ??
      'home');
  const [category, setCategory] = useState<PlanCategory>(resolvedInitCat);
  const [serviceIds, setServiceIds] = useState<string[]>(() =>
    copiedMeta?.serviceIds ? [...copiedMeta.serviceIds] : [...SCENARIO_MAP[resolvedInitCat].defaultServices],
  );
  const [editTab, setEditTab] = useState<'basic' | 'tasks' | 'links'>('basic');
  const [paneDir, setPaneDir] = useState<'' | 'is-fwd' | 'is-back'>('');
  const [sceneMenuOpen, setSceneMenuOpen] = useState(false);
  const sceneMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!sceneMenuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (sceneMenuRef.current && !sceneMenuRef.current.contains(e.target as Node)) {
        setSceneMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSceneMenuOpen(false);
    };
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [sceneMenuOpen]);

  const selectScenario = (next: PlanCategory) => {
    const sc = SCENARIO_MAP[next];
    setCategory(next);
    setServiceIds([...sc.defaultServices]);
    setSceneMenuOpen(false);
    if (next !== 'meal') {
      setLinked(undefined);
      setMatched(false);
      setConfirmedMeal(undefined);
      setRecipeConfirmed(false);
    }
  };
  const switchEditTab = (next: 'basic' | 'tasks' | 'links') => {
    if (next === editTab) return;
    const order = ['basic', 'tasks', 'links'] as const;
    setPaneDir(order.indexOf(next) > order.indexOf(editTab) ? 'is-fwd' : 'is-back');
    setEditTab(next);
  };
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
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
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
  const [menuOpen, setMenuOpen] = useState(() => Boolean(d.shopping || copied));
  const tasksRef = useRef<HTMLElement>(null);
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
      if (/菜单|菜谱|采购|忌口|菜名|食材/u.test(message)) {
        setEditTab('basic');
        setMenuOpen(true);
      }
      if (/任务|分工|负责人/u.test(message)) {
        setEditTab('tasks');
        tasksRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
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
      <div className="r-page bl-page fa-page fa-maple-page fa-maple-draft" inert={!!dateField}>
        <BillsHeader title={stage === 'review' ? '确认安排' : '新建安排'} />
        <main className="r-scroll fa-wrap">
          {stage !== 'review' && (
            <>
              {/* 顶部场景头 + iOS 26 液态玻璃下拉选单（无横向截断滑槽） */}
              <div className="fa-scene-anchor" ref={sceneMenuRef}>
                {stage === 'prompt' ? (
                  <button
                    type="button"
                    className={`fa-scene-trigger${sceneMenuOpen ? ' is-open' : ''}`}
                    aria-expanded={sceneMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setSceneMenuOpen((v) => !v)}
                  >
                    <span
                      key={category}
                      className={`fps-tile is-${scenarioDef.tone} fps-pop-in fa-compact-ic`}
                      aria-hidden="true"
                    >
                      <HeroIcon size={22} strokeWidth={2.1} />
                    </span>
                    <span className="fa-compact-tx">
                      <span className="fa-scene-name-row">
                        <strong>{scenarioDef.name}</strong>
                      </span>
                      <small>{scenarioDef.subtitle}</small>
                    </span>
                    <span className="fa-scene-switch-pill" aria-hidden="true">
                      <span>切换场景</span>
                      <ChevronsUpDown size={14} strokeWidth={2.2} />
                    </span>
                  </button>
                ) : (
                  <section className="fa-compact-head">
                    <button
                      type="button"
                      className="fa-compact-ic-btn"
                      aria-label="切换场景类型"
                      aria-expanded={sceneMenuOpen}
                      aria-haspopup="menu"
                      onClick={() => setSceneMenuOpen((v) => !v)}
                    >
                      <span
                        key={category}
                        className={`fps-tile is-${scenarioDef.tone} fps-pop-in fa-compact-ic`}
                        aria-hidden="true"
                      >
                        <HeroIcon size={22} strokeWidth={2.1} />
                      </span>
                    </button>
                    <div className="fa-compact-tx">
                      <input
                        className="fa-compact-title-in"
                        aria-label="安排名称"
                        value={d.title}
                        onChange={(e) => patch({ title: e.target.value })}
                        maxLength={80}
                        placeholder="给这次安排起个名字"
                      />
                      <small>发布前仅自己可见 · 可随时调整</small>
                    </div>
                    <button
                      type="button"
                      className={`fa-scene-switch-pill${sceneMenuOpen ? ' is-open' : ''}`}
                      aria-expanded={sceneMenuOpen}
                      aria-haspopup="menu"
                      onClick={() => setSceneMenuOpen((v) => !v)}
                    >
                      <span>{scenarioDef.name}</span>
                      <ChevronsUpDown size={14} strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </section>
                )}

                {sceneMenuOpen && (
                  <div className="fa-scene-menu" role="menu" aria-label="选择安排场景">
                    {PLAN_SCENARIOS.map((sc) => {
                      const Icon = sc.icon;
                      const active = sc.id === category;
                      return (
                        <button
                          key={sc.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          className={`fa-scene-menu-item${active ? ' is-on' : ''}`}
                          onClick={() => selectScenario(sc.id)}
                        >
                          <span className={`fps-tile is-${sc.tone} fa-scene-menu-ic`} aria-hidden="true">
                            <Icon size={17} strokeWidth={2.1} />
                          </span>
                          <span className="fa-scene-menu-tx">
                            <strong>{sc.name}</strong>
                            <small>{sc.subtitle}</small>
                          </span>
                          {active && <Check size={16} strokeWidth={2.5} className="fa-scene-menu-chk" aria-hidden />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {stage === 'prompt' && (
                <div className="fa-prompt-stack">
                  <section className="fa-card-compose" aria-label="需求输入">
                    <div className="fa-compose-head">
                      <label htmlFor="fa-prompt-input">一句话说需求</label>
                      {prompt.trim() && (
                        <button type="button" className="fa-compose-clear" onClick={() => setPrompt('')}>
                          清空
                        </button>
                      )}
                    </div>
                    <textarea
                      id="fa-prompt-input"
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      maxLength={240}
                      rows={3}
                      placeholder={`比如：${scenarioDef.phrase}`}
                    />
                    <div key={category} className="fa-idea-bar fps-pop-in">
                      <AppleChipGroup
                        options={SCENARIO_IDEAS[category].map((idea) => ({ value: idea.text, label: idea.label }))}
                        value={
                          SCENARIO_IDEAS[category].some((idea) => idea.text === prompt.trim()) ? prompt.trim() : ''
                        }
                        onChange={setPrompt}
                        ariaLabel="场景快捷填充"
                        variant="chips"
                        layout="wrap"
                      />
                    </div>
                  </section>

                  <section className="fa-card-group" aria-label="时间与人数">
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
                  </section>

                  <p className="fa-privacy-note">点 AI 才会发送需求、时间与人数，请勿输入姓名、住址等隐私信息</p>
                </div>
              )}
            </>
          )}
          {stage === 'edit' && (
            <>
              {/* 三段式液态玻璃分页滑块：基础 / 分工 / 联动 */}
              <div className="fa-edit-seg">
                <AppleChipGroup
                  ariaLabel="编辑分页"
                  value={editTab}
                  onChange={switchEditTab}
                  variant="track"
                  fullWidth
                  options={[
                    { value: 'basic', label: '基础信息' },
                    { value: 'tasks', label: '分工', badge: d.tasks.length },
                    { value: 'links', label: '联动', badge: serviceIds.length },
                  ]}
                />
              </div>

              <div key={editTab} className={`fa-edit-pane${paneDir ? ` ${paneDir}` : ''}`}>
                {editTab === 'basic' && (
                  <>
                    <section className="fa-card-group" aria-label="时间与人数">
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
                    </section>
                    {intent && (
                      <AppleDisclosure
                        title="修改原句重新生成"
                        badge="AI 草案"
                        icon={<Sparkles size={16} strokeWidth={2} aria-hidden="true" />}
                      >
                        <div className="fa-form">
                          <textarea
                            value={prompt}
                            maxLength={240}
                            rows={3}
                            aria-label="原始一句话"
                            onChange={(event) => setPrompt(event.target.value)}
                          />
                          <Button kind="ghost" loading={busy === 'ai'} onClick={() => void ai()}>
                            <Sparkles size={16} aria-hidden /> AI 重新生成
                          </Button>
                        </div>
                      </AppleDisclosure>
                    )}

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
                      <AppleDisclosure
                        title="菜单与采购"
                        badge="手填"
                        icon={<Utensils size={16} strokeWidth={2} aria-hidden="true" />}
                        open={menuOpen}
                        onOpenChange={setMenuOpen}
                      >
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
                      </AppleDisclosure>
                    )}

                    {!isMeal && (
                      <AppleDisclosure
                        title="准备清单"
                        badge={lines(d.shopping).length ? `${lines(d.shopping).length} 项` : '选填'}
                        icon={<ClipboardList size={16} strokeWidth={2} aria-hidden="true" />}
                        open={menuOpen}
                        onOpenChange={setMenuOpen}
                      >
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
                      </AppleDisclosure>
                    )}
                  </>
                )}

                {editTab === 'tasks' && (
                  <section className="fa-rem-card" ref={tasksRef} aria-label="分工">
                    <div className="fa-rem-head">
                      <div className="fa-rem-title">
                        <ClipboardList size={17} strokeWidth={2.1} aria-hidden />
                        <span>分工</span>
                      </div>
                      <small>{d.tasks.length ? `${d.tasks.length} 项任务` : '至少 1 项'}</small>
                    </div>

                    {d.tasks.length === 0 ? (
                      <div className="fa-rem-empty">
                        <p>暂未分配任务，可一键填入常用分工或手动添加。</p>
                        <button
                          type="button"
                          className="fa-rem-add"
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
                        </button>
                      </div>
                    ) : (
                      <div className="fa-rem-list">
                        {d.tasks.map((t, i) => {
                          const dueStr = inputTime(t.due);
                          const shortDue = dueStr ? `${dueStr.slice(5).replace('T', ' ')} 前` : '未设截止时间';
                          return (
                            <button
                              key={t.localId}
                              type="button"
                              className="fa-rem-row"
                              onClick={() => setEditingTaskId(t.localId)}
                            >
                              <span className="fa-rem-num">{i + 1}</span>
                              <span className="fa-rem-main">
                                <b>{t.title.trim() || '未命名任务'}</b>
                                <small>
                                  {memberName(data, t.assignee_id)} · {shortDue}
                                </small>
                              </span>
                              <ChevronRight size={16} strokeWidth={2} className="fa-rem-chev" aria-hidden />
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="fa-rem-foot">
                      {d.tasks.length < 12 && (
                        <button
                          type="button"
                          className="fa-rem-add"
                          onClick={() => {
                            const localId = requestId();
                            patch({
                              tasks: [...d.tasks, { title: '', assignee_id: data.me_id, due: '', localId }],
                            });
                            setEditingTaskId(localId);
                          }}
                        >
                          <Plus size={15} strokeWidth={2.3} aria-hidden />
                          添加分工
                        </button>
                      )}
                      <span className="fa-rem-note">点击任意任务编辑 · 自己负责无需邀请</span>
                    </div>
                  </section>
                )}

                {editTab === 'links' && (
                  <LinkedServicesCard
                    editable
                    title="联动服务（发布后可一键直达）"
                    serviceIds={serviceIds}
                    onChange={setServiceIds}
                    ctx={{ title: d.title || scenarioDef.name, at: d.at, people: d.people, category }}
                  />
                )}
              </div>
            </>
          )}
          {stage === 'review' && (
            <div className="fa-rv-wrap fps-stage-in">
              {/* 居中苹果风 Hero：场景图标 + 标题 + 时间人数 + 场景标签 */}
              <section className="fa-rv-hero">
                <span className={`fps-tile is-${scenarioDef.tone} fa-rv-ic fps-pop-in`} aria-hidden="true">
                  <HeroIcon size={28} strokeWidth={2} />
                </span>
                <h2>{d.title || scenarioDef.name}</h2>
                <p className="fa-rv-meta">
                  {d.at.replace('T', ' ')} · {d.people} 人 · 北京时间
                </p>
                <span className="fps-cat-chip">{scenarioDef.name}</span>
              </section>

              {/* 菜品或准备清单卡片（仅填写时展示） */}
              {((isMeal && d.dishes.trim()) || d.shopping.trim()) && (
                <section className="fa-rv-card" aria-label={isMeal ? '本餐菜单与采购' : '准备清单'}>
                  <div className="fa-rv-card-head">
                    <strong>{isMeal ? '本餐菜单与采购' : '准备清单'}</strong>
                  </div>
                  {isMeal && d.dishes.trim() && (
                    <div className="fa-rv-tags">
                      {lines(d.dishes).map((dish) => (
                        <span key={dish} className="fa-rv-tag">
                          {dish}
                        </span>
                      ))}
                    </div>
                  )}
                  {d.shopping.trim() && (
                    <p className="fa-rv-sub">
                      {isMeal ? '采购清单：' : '准备物品：'}
                      {lines(d.shopping).join('、')}
                    </p>
                  )}
                </section>
              )}

              {/* 分工清单苹果分组卡 */}
              <section className="fa-rv-card" aria-label="分工清单">
                <div className="fa-rv-card-head">
                  <strong>分工安排</strong>
                  <span className="fa-rv-cnt">{d.tasks.length} 项</span>
                </div>
                <ul className="fa-rv-tasks">
                  {d.tasks.map((t, idx) => {
                    const who = memberName(data, t.assignee_id);
                    const isMe = t.assignee_id === data.me_id;
                    const dueStr = inputTime(t.due).replace('T', ' ');
                    const shortDue = dueStr.length >= 16 ? dueStr.slice(5, 16) : dueStr;
                    return (
                      <li key={t.localId} className="fa-rv-task" style={{ '--i': idx } as CSSProperties}>
                        <span className={`fa-rv-av${isMe ? ' is-me' : ''}`} aria-hidden="true">
                          {who.slice(0, 1)}
                        </span>
                        <div className="fa-rv-task-tx">
                          <b>{t.title}</b>
                          <small>
                            {who} · {shortDue} 前
                          </small>
                        </div>
                        <span className={`fa-rv-pill${isMe ? ' is-me' : ''}`}>{isMe ? '我负责' : '待回应'}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>

              <p className="fa-rv-note">发布后，被分工的家人可在家庭规划中看到并回应。不会发短信，也不会替家人接单。</p>
            </div>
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
              <>
                <Button kind="ghost" disabled={!!busy} onClick={() => setStage('edit')}>
                  返回修改
                </Button>
                <Button loading={busy === 'publish'} onClick={() => void send()}>
                  发布安排
                </Button>
              </>
            )}
          </div>
        </main>
      </div>
      {(() => {
        const idx = editingTaskId ? d.tasks.findIndex((x) => x.localId === editingTaskId) : -1;
        const task = idx >= 0 ? d.tasks[idx] : null;
        if (!task) return null;
        const dueVal = inputTime(task.due);
        const duePretty = dueVal
          ? `${dueVal.slice(5, 7).replace(/^0/, '')}月${dueVal.slice(8, 10).replace(/^0/, '')}日 ${dueVal.slice(11, 16)}`
          : '选择时间';
        const QUICK_TASKS = isMeal
          ? ['采购食材', '洗菜备菜', '做饭开饭', '餐后收拾']
          : ['提前准备资料', '出发接送', '核对清单', '收尾整理'];
        return (
          <ActionSheet
            title={`编辑任务 ${idx + 1}`}
            maple
            returnFocus={() => tasksRef.current}
            onClose={() => setEditingTaskId(null)}
          >
            <div className="fa-task-sheet">
              {/* ① 顶部大号图标标题卡 + 快捷词胶囊 */}
              <div className="fa-ts-hero">
                <span className="fa-ts-hero-ic" aria-hidden="true">
                  <ClipboardList size={20} strokeWidth={2} />
                </span>
                <input
                  className="fa-ts-hero-in"
                  value={task.title}
                  maxLength={80}
                  aria-label="任务内容"
                  placeholder="输入要做的事…"
                  onChange={(e) => updateTask(idx, { title: e.target.value })}
                />
              </div>
              <div className="fa-ts-quick">
                <AppleChipGroup
                  options={QUICK_TASKS}
                  value={QUICK_TASKS.includes(task.title) ? task.title : ''}
                  onChange={(q) => updateTask(idx, { title: q })}
                  ariaLabel="快捷任务"
                  variant="chips"
                  layout="wrap"
                />
              </div>

              {/* ② iOS 全宽单行「负责人」（与下方截止时间 1:1 对称，去孤立小方卡与重复字） */}
              <div className="fa-ts-who-row">
                <span className="fa-ts-time-ic" aria-hidden="true">
                  <UserRound size={17} strokeWidth={2} />
                </span>
                <span className="fa-ts-time-lbl">负责人</span>
                <div className="fa-ts-who-pills">
                  <AppleChipGroup
                    options={data.members.map((m) => {
                      const name = memberName(data, m.id);
                      const isMe = m.id === data.me_id;
                      const single = data.members.length === 1;
                      return {
                        value: String(m.id),
                        label: isMe && single ? '我自己' : name,
                        icon: isMe ? <UserCheck size={14} strokeWidth={2.2} /> : undefined,
                      };
                    })}
                    value={task.assignee_id ? String(task.assignee_id) : ''}
                    onChange={(v) => updateTask(idx, { assignee_id: Number(v) })}
                    ariaLabel="选择负责人"
                    variant="chips"
                    layout="scroll"
                  />
                </div>
              </div>

              {/* ③ iOS 单行分组截止时间条 */}
              <button
                type="button"
                className="fa-ts-time-row"
                onClick={(e) =>
                  setDateField({
                    label: '什么时候前完成',
                    value: dueVal,
                    max: d.at || undefined,
                    trigger: e.currentTarget,
                    select: (value) => updateTask(idx, { due: wireTime(value) }),
                  })
                }
              >
                <span className="fa-ts-time-ic" aria-hidden="true">
                  <Calendar size={18} strokeWidth={2} />
                </span>
                <span className="fa-ts-time-lbl">截止时间</span>
                <span className="fa-ts-time-pill">
                  {duePretty}
                  <ChevronRight size={14} strokeWidth={2.2} aria-hidden="true" />
                </span>
              </button>

              <div className="fa-ts-actions">
                <button
                  type="button"
                  className="fa-ts-del"
                  onClick={() => {
                    patch({ tasks: d.tasks.filter((_, i) => i !== idx) });
                    setEditingTaskId(null);
                  }}
                >
                  <Trash2 size={15} aria-hidden />
                  删除任务
                </button>
                <button type="button" className="fa-ts-done" onClick={() => setEditingTaskId(null)}>
                  完成
                </button>
              </div>
            </div>
          </ActionSheet>
        );
      })()}
      {dateField && (
        <ActionSheet title={dateField.label} maple returnFocus={() => dateField.trigger} onClose={closeDate}>
          <DateTimeEditor field={dateField} onBack={closeDate} />
        </ActionSheet>
      )}
    </>
  );
}
