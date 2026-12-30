import { Check, CookingPot, ReceiptText, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppleDisclosure, Button } from '../../components';
import { type Dish, foods } from '../recipes/cookbook';
import { getMeal, listMeals, type MealSnapshot, saveMenu } from '../recipes/meal-api';
import { arrange, meals } from '../recipes/planner';
import { PeopleField } from './ActionControls';
import { type Action, inputTime, type Plan } from './action-api';
import { validDay } from './action-intent';
import { changes, gramsLine, type MealChoice, remaining, slotFor } from './meal-model';
import './meal-panel.css';

type Ready = { choice: MealChoice; shopping: string[]; snapshot: MealSnapshot };
type PickerProps = {
  at: string;
  people: number;
  source?: MealSnapshot;
  plan?: Plan;
  pending?: boolean;
  onApply: (value: Ready) => void;
  onManual?: () => void;
  onBack?: () => void;
  onMatched?: (hasMeals: boolean) => void;
};

function Instructions({ dish, count }: { dish: Dish; count: number }) {
  return (
    <AppleDisclosure title={dish.name} badge="做法" compact className="fm-method">
      <p>{dish.ingredients.map(([key, grams]) => `${foods[key][0]} ${grams * count} 克`).join(' · ')}</p>
      <p>{dish.method}</p>
    </AppleDisclosure>
  );
}

// 只读匹配：没有任何候选时才显示生成和手填。精确引用失效绝不悄悄改用另一个版本。
export function MealPicker({ at, people, source, plan, pending, onApply, onManual, onBack, onMatched }: PickerProps) {
  const date = at.slice(0, 10);
  const slot = slotFor(at);
  const [rows, setRows] = useState<MealSnapshot[] | undefined>(source ? [source] : undefined);
  const [selected, setSelected] = useState(source);
  const [extra, setExtra] = useState('');
  const [count, setCount] = useState(people);
  const [swaps, setSwaps] = useState<number[]>([]);
  const [issue, setIssue] = useState('');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, retry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 手动重试需重新拉取，且忽略已过时返回。
  useEffect(() => {
    if (source || !validDay(date)) return;
    let alive = true;
    setIssue('');
    setRows(undefined);
    setSelected(undefined);
    listMeals(date, slot).then(
      (items) => {
        if (!alive) return;
        setRows(items);
        onMatched?.(items.length > 0);
        if (items.length === 1) setSelected(items[0]);
      },
      (err) => {
        if (!alive) return;
        const status = (err as { status?: number })?.status;
        if (status === 404 || /找不到这份行动单/.test(String(err?.message || ''))) {
          setRows([]);
          onMatched?.(false);
          return;
        }
        setIssue(err.message || '菜谱读取失败');
      },
    );
    return () => {
      alive = false;
    };
  }, [date, slot, source, attempt, onMatched]);
  const generate = async () => {
    if (busy || !checked) return;
    setIssue('');
    try {
      setBusy(true);
      const options = arrange({ members: [], extra, fridge: [], date, period: 'day', variant: 0, single: true });
      if (options.error || !options.days[0]) throw new Error(options.error || '没有合适的菜谱');
      const saved = await saveMenu({
        days: options.days,
        people: count,
        avoid: [...options.prefs.blocked],
        bought: {},
      });
      const meal = await getMeal({ ...saved, slot, date });
      setRows([meal]);
      onMatched?.(true);
      setSelected(meal);
      setChecked(false);
      setExtra('');
    } catch (e) {
      setIssue((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const active = plan ? count : people;
  const reuse = !!source && !plan && (source.date !== date || source.slot !== slot);
  const preview = selected && changes(selected, active, extra, swaps, plan?.cooked ?? [], plan?.cooked_people);
  const stock = [
    ...(plan?.acquired ?? plan?.bought ?? []),
    ...Object.entries(selected?.bought ?? {}).map(([key, grams]) =>
      gramsLine(foods[key as keyof typeof foods][0], grams),
    ),
  ];
  const missing = preview ? remaining(preview.ingredients, stock) : [];
  const clear = () => {
    setChecked(false);
    setIssue('');
  };
  if (!validDay(date)) return <p className="fa-hint">选择时间后，将按日期和餐次查找智能菜谱。</p>;
  return (
    <section className="fm-meal" aria-label="匹配智能菜谱">
      <div className="fm-heading">
        <strong>
          <CookingPot size={17} aria-hidden /> {meals[slot]} · {date.slice(5).replace('-', '/')}
        </strong>
        {onBack && (
          <button type="button" className="fa-plain" onClick={onBack}>
            取消调整
          </button>
        )}
      </div>
      {!rows && !issue && <p role="status">正在查找本餐…</p>}
      {issue && (
        <p role="alert" className="fa-error">
          {issue}
        </p>
      )}
      {!rows && issue && (
        <Button kind="ghost" onClick={() => retry(attempt + 1)}>
          重新查找
        </Button>
      )}
      {rows && rows.length > 1 && (
        <>
          <p>找到 {rows.length} 份菜单，请选一份。</p>
          {rows.map((m) => (
            <button
              key={m.recipeId}
              type="button"
              className="fm-candidate"
              aria-pressed={selected?.recipeId === m.recipeId}
              onClick={() => {
                setSelected(m);
                setSwaps([]);
                clear();
              }}
            >
              <b>{m.dishes.map((dish) => dish.name).join('、')}</b>
              <small>
                {m.people} 人 · {m.recipeId.slice(-6)} · v{m.version}
              </small>
            </button>
          ))}
        </>
      )}
      {rows?.length === 0 && <p>这顿还没有菜谱。核对忌口后生成，也可以手填。</p>}
      {selected && preview && (
        <>
          <p>
            {source ? '沿用指定菜谱' : rows?.length === 1 ? '已带入唯一匹配' : '已选菜单'} ·{' '}
            {selected.recipeId.slice(-6)} · v{selected.version} · 原菜单 {selected.people} 人
          </p>
          {reuse && (
            <p className="fm-diff">
              这份菜谱原为 {selected.date} {meals[selected.slot]}。请确认沿用这份菜谱安排在新的时间。
            </p>
          )}
          {selected.avoid.length > 0 && <p>已避开：{selected.avoid.map((key) => foods[key][0]).join('、')}</p>}
          {preview.dishes.map((dish, index) => (
            <div className="fm-dish" key={dish.name}>
              <Instructions dish={dish} count={plan?.cooked_people?.[dish.name] ?? active} />
              {plan?.cooked?.includes(dish.name) ? (
                <small>已做好</small>
              ) : (
                <button
                  type="button"
                  className="fm-swap"
                  aria-label={`更换${dish.name}`}
                  onClick={() => {
                    const updated = [...swaps];
                    updated[index] = (updated[index] ?? 0) + 1;
                    setSwaps(updated);
                    clear();
                  }}
                >
                  <RefreshCw size={15} aria-hidden /> 换一道
                </button>
              )}
            </div>
          ))}
          <p className="fm-need">{missing.length ? `还缺：${missing.join('、')}` : '本餐食材已备齐'}</p>
        </>
      )}
      {(selected || rows?.length === 0) && (
        <div className="fa-form">
          {plan && (
            <PeopleField
              value={active}
              change={(n) => {
                setCount(n);
                clear();
              }}
            />
          )}
          <label>
            {selected ? '补充忌口' : '本次忌口'}
            <input
              value={extra}
              maxLength={150}
              placeholder="例如：虾、花生"
              onChange={(e) => {
                setExtra(e.target.value);
                clear();
              }}
            />
          </label>
          {preview && !preview.error && (preview.notes.length > 0 || preview.gramsDiff.length > 0) && (
            <div className="fm-diff" role="status">
              <strong>请核对这次变更</strong>
              {preview.notes.map((s) => (
                <div key={s}>{s}</div>
              ))}
              {preview.gramsDiff.length > 0 && <p>{preview.gramsDiff.join('、')}</p>}
              <p>只调整本餐，已经买好和做完的记录保留。</p>
            </div>
          )}
          {preview?.error && (
            <p className="fa-error" role="alert">
              {preview.error}
            </p>
          )}
          {swaps.length > 0 && (
            <button
              className="fa-plain"
              type="button"
              onClick={() => {
                setSwaps([]);
                clear();
              }}
            >
              撤销换菜
            </button>
          )}
          <button
            type="button"
            aria-pressed={checked}
            className={`fa-ios-check${checked ? ' is-on' : ''}`}
            onClick={() => setChecked((v) => !v)}
          >
            <span className="fa-ios-check-dot" aria-hidden="true">
              {checked && <Check size={13} strokeWidth={3} />}
            </span>
            <span>{selected ? '已核对人数、忌口和本餐变化' : '已核对用餐人数和忌口'}</span>
          </button>
          {preview && selected ? (
            <Button
              disabled={!checked || !!preview.error || !!pending}
              onClick={() =>
                onApply({
                  snapshot: {
                    ...selected,
                    people: active,
                    avoid: preview.choice.avoid,
                    dishes: preview.dishes,
                    ingredients: preview.ingredients,
                  },
                  choice: reuse ? { ...preview.choice, reuse: true } : preview.choice,
                  shopping: preview.ingredients.map(({ name, grams }) => gramsLine(name, grams)),
                })
              }
            >
              {plan?.meal ? '确认本次调整' : '确认使用这顿饭'}
            </Button>
          ) : (
            <div className="fa-meal-btns">
              {!preview && onManual && (
                <Button kind="ghost" disabled={busy} onClick={onManual}>
                  手填菜单
                </Button>
              )}
              <Button loading={busy} disabled={!checked || busy} onClick={() => void generate()}>
                AI 生成{meals[slot]}
              </Button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function ManualMeal({ onApply, cancel, busy }: { onApply: (a: Action) => void; cancel: () => void; busy: boolean }) {
  const [dishes, setDishes] = useState('');
  const [shopping, setShopping] = useState('');
  const [checked, setChecked] = useState(false);
  const lines = (s: string) => [
    ...new Set(
      s
        .split('\n')
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
  return (
    <section className="fm-meal fa-form">
      <label>
        菜单（每行一项）
        <textarea
          value={dishes}
          onChange={(e) => {
            setDishes(e.target.value);
            setChecked(false);
          }}
        />
      </label>
      <label>
        采购清单（每行一项）
        <textarea
          value={shopping}
          onChange={(e) => {
            setShopping(e.target.value);
            setChecked(false);
          }}
        />
      </label>
      <button
        type="button"
        aria-pressed={checked}
        className={`fa-ios-check${checked ? ' is-on' : ''}`}
        onClick={() => setChecked((v) => !v)}
      >
        <span className="fa-ios-check-dot" aria-hidden="true">
          {checked && <Check size={13} strokeWidth={3} />}
        </span>
        <span>已核对本次菜单及忌口</span>
      </button>
      <div className="fa-meal-btns">
        <Button kind="ghost" onClick={cancel}>
          返回
        </Button>
        <Button
          disabled={!checked || !lines(dishes).length || busy}
          onClick={() =>
            onApply({
              type: 'manual_meal',
              manual_meal: { dishes: lines(dishes), shopping: lines(shopping), confirmed: true },
            })
          }
        >
          确认手填菜单
        </Button>
      </div>
    </section>
  );
}

export function LinkedMeal({
  plan,
  me,
  busy,
  perform,
  canPurchase,
}: {
  plan: Plan;
  me: number;
  busy: boolean;
  perform: (change: Action) => Promise<void>;
  canPurchase: boolean;
}) {
  const [adjust, setAdjust] = useState(false);
  const [manual, setManual] = useState(false);
  const owner = plan.owner_id === me;
  const current = plan.meal;
  const editable = owner && plan.status === 'active';
  const cook = plan.tasks.find((t) => t.id === plan.cook_task_id);
  const noMenu = !plan.dishes.length && !plan.shopping.length;
  const missing = plan.missing ?? plan.shopping.filter((item) => !plan.bought.includes(item));
  return (
    <>
      {editable && ((noMenu && !current) || adjust) ? (
        manual ? (
          <ManualMeal onApply={(a) => void perform(a)} cancel={() => setManual(false)} busy={busy} />
        ) : (
          <MealPicker
            at={inputTime(plan.at)}
            plan={plan}
            people={plan.people}
            source={current}
            pending={busy}
            onBack={current ? () => setAdjust(false) : undefined}
            onManual={() => setManual(true)}
            onApply={({ choice }) => void perform({ type: 'meal', meal_choice: choice })}
          />
        )
      ) : (
        (current || plan.dishes.length > 0 || plan.shopping.length > 0) && (
          <section className="fm-meal" aria-label="这一餐">
            <div className="fm-heading">
              <strong>
                <CookingPot size={17} aria-hidden />
                {current ? meals[current.slot] : '本餐菜单'}
              </strong>
              {current && editable && cook?.status !== 'done' && (
                <button className="fa-plain" type="button" onClick={() => setAdjust(true)}>
                  调整本餐
                </button>
              )}
            </div>
            {current && (
              <p>
                智能菜谱 · {current.date} · {current.recipeId.slice(-6)} · v{current.version}
              </p>
            )}
            {current ? (
              current.dishes.map((dish) => {
                const done = plan.cooked?.includes(dish.name);
                return (
                  <div className="fm-dish" key={dish.name}>
                    <Instructions dish={dish} count={plan.cooked_people?.[dish.name] ?? plan.people} />
                    {done ? (
                      <small>
                        <Check size={14} aria-hidden /> 已做好
                      </small>
                    ) : (
                      cook?.assignee_id === me &&
                      cook.status === 'accepted' &&
                      plan.status === 'active' && (
                        <label className="fm-cook">
                          <input
                            type="checkbox"
                            checked={false}
                            disabled={busy}
                            aria-label={`做好${dish.name}`}
                            onChange={() => void perform({ type: 'cook', item: dish.name })}
                          />
                          做好
                        </label>
                      )
                    )}
                  </div>
                );
              })
            ) : (
              <p>{plan.dishes.join('、')}</p>
            )}
            <p className="fm-need">
              {missing.length ? `还缺：${missing.join('、')}` : plan.shopping.length ? '本餐食材已备齐' : '未列采购项'}
            </p>
            {!!plan.extra_bought?.length && <p>此前已买：{plan.extra_bought.join('、')}</p>}
            <div className="fm-heading">
              <span>{plan.meal_cost_fen ? `本餐费用 ¥${(plan.meal_cost_fen / 100).toFixed(2)}` : '未记餐费'}</span>
              {canPurchase && !!plan.shopping.length && (
                <Link className="fa-text-link" to={`/s/ledger/scan?meal=${encodeURIComponent(plan.id)}`}>
                  <ReceiptText size={16} aria-hidden />
                  拍小票记账
                </Link>
              )}
            </div>
            {canPurchase && <p>记账可选。已有食材也可直接在采购清单勾选。</p>}
          </section>
        )
      )}
    </>
  );
}
