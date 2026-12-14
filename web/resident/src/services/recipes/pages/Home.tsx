import { ChevronRight, ListChecks, Plus, RefreshCw } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Button,
  ErrorState,
  IosSegmented,
  IosSheet,
  NavBar,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { BASE, getMembers, kitchenChanged, type MealKey, type Member, todayCn } from '../api';
import type { Dish } from '../cookbook';
import { arrange, type Period, periods, replaceDish } from '../planner';
import { DayMenu, DayShopping } from './DayMenu';
import { DinerAvatarButton, GuestSheet, SELF_DINER } from './DiningPeople';
import LeftoverSafety from './LeftoverSafety';
import PeriodOverview from './PeriodOverview';
import RecipeCalendar from './RecipeCalendar';
import '../planner.css';

export default function Home({ initialPeriod = 'day' }: { initialPeriod?: Period }) {
  const [members, reloadMembers, memberError] = useLoad(getMembers);
  useEffect(() => {
    const refresh = () => {
      reloadMembers();
    };
    kitchenChanged.addEventListener('change', refresh);
    return () => kitchenChanged.removeEventListener('change', refresh);
  }, [reloadMembers]);
  return (
    <div className="r-page rc-page rc-planner">
      <NavBar
        title="智能菜谱"
        right={
          <Link className="rc-link" to={`${BASE}/mine`}>
            我的菜谱
          </Link>
        }
      />
      {memberError ? (
        <ErrorState message={memberError} onRetry={reloadMembers} />
      ) : !members ? (
        <Skeleton className="r-scroll rc-loading">
          <Sk w="42%" h={23} />
          <Sk w="100%" h={108} r={18} />
          <Sk w="100%" h={44} r={22} />
          <Sk w="100%" h={165} r={22} />
        </Skeleton>
      ) : (
        <Planner key={initialPeriod} members={members} initialPeriod={initialPeriod} />
      )}
    </div>
  );
}

type Participation = 'out' | 'removed';
type PlannerSurface = 'guest' | 'regenerate' | 'confirmPeriod';
type DishChoices = Partial<Record<string, Partial<Record<MealKey, Partial<Record<number, Dish>>>>>>;
const mealKeys = ['breakfast', 'lunch', 'dinner'] as const;
function Planner({ members, initialPeriod }: { members: Member[]; initialPeriod: Period }) {
  const [excluded, setExcluded] = useState<Partial<Record<number, Participation>>>({});
  const [guests, setGuests] = useState<Member[]>([]);
  const [surface, setSurface] = useState<PlannerSurface | null>(null);
  const regenerateTrigger = useRef<HTMLDivElement>(null);
  const nextGuest = useRef(-2);
  const addGuestButton = useRef<HTMLButtonElement>(null);
  const [extra, setExtra] = useState('');
  const [showExtra, setShowExtra] = useState(false);
  const [period, setPeriod] = useState<Period>(initialPeriod);
  const [date, setDate] = useState(todayCn);
  const [selectedDate, setSelectedDate] = useState(date);
  const [dayVariants, setDayVariants] = useState<Partial<Record<string, number>>>({});
  const [mealView, setMealView] = useState<MealKey | 'all'>('breakfast');
  const [lastMeal, setLastMeal] = useState<MealKey>('breakfast');
  const [shopping, setShopping] = useState(false);
  const [choices, setChoices] = useState<DishChoices>({});
  const toast = useToast();
  const scroll = useRef<HTMLDivElement>(null);
  const schedule = useRef<HTMLElement>(null);
  const family = members.length ? members : [SELF_DINER];
  const diners = [...family, ...guests];
  const picked = diners.filter((m) => !excluded[m.id]);
  const removed = family.filter((m) => excluded[m.id] === 'removed');
  const people = picked.length;
  const closeGuest = () => {
    setSurface(null);
    requestAnimationFrame(() => addGuestButton.current?.focus({ preventScroll: true }));
  };
  const addGuest = (name: string, allergies: string) => {
    const id = nextGuest.current--;
    setGuests((current) => [...current, { id, name, allergies, conditions: [], condition_names: [] }]);
    closeGuest();
  };
  const planInputs = { members: picked, extra, fridge: [], single: false };
  const { days: generated, error, prefs } = arrange({ ...planInputs, period, date, variant: 0 });
  const days = generated.map((initial) => {
    const epoch = dayVariants[initial.date];
    const base = epoch
      ? (arrange({ ...planInputs, period: 'day', date: initial.date, variant: epoch }).days[0] ?? initial)
      : initial;
    const overrides = choices[base.date];
    if (!overrides) return base;
    const current = { ...base };
    for (const meal of mealKeys) {
      current[meal] = base[meal].map((dish, i) => {
        const changed = overrides[meal]?.[i];
        return changed?.ingredients.every(([key]) => !prefs.blocked.has(key)) ? changed : dish;
      });
    }
    return current;
  });
  const day = days.find((d) => d.date === selectedDate) ?? days[0];
  const swapDish = (meal: MealKey, index: number) => {
    if (!day) return;
    const next = replaceDish(day, meal, index, prefs);
    if (!next) {
      toast('没有另一道符合本次忌口的同类菜，保留原菜。');
      return;
    }
    const dayKey = day.date;
    setChoices((current) => ({
      ...current,
      [dayKey]: {
        ...current[dayKey],
        [meal]: { ...current[dayKey]?.[meal], [index]: next },
      },
    }));
    toast(`已换成「${next.name}」`);
  };
  const include = (id: number, state?: Participation) => setExcluded((current) => ({ ...current, [id]: state }));
  const regenerate = (entirePeriod = false) => {
    if (!day) return;
    const dateKeys = new Set(entirePeriod ? days.map((item) => item.date) : [day.date]);
    setDayVariants((current) => {
      const next = { ...current };
      for (const key of dateKeys) next[key] = (current[key] ?? 0) + 1;
      return next;
    });
    setChoices((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !dateKeys.has(key))));
    setSurface(null);
    const scroller = scroll.current;
    const top = schedule.current?.getBoundingClientRect().top;
    if (scroller && top != null)
      scroller.scrollBy({
        top: top - scroller.getBoundingClientRect().top,
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
      });
  };
  const closeRegenerate = () => {
    setSurface(null);
    requestAnimationFrame(() =>
      regenerateTrigger.current
        ?.querySelector<HTMLButtonElement>('button:last-of-type')
        ?.focus({ preventScroll: true }),
    );
  };
  const periodLabel = period === 'week' ? '整周' : '整月';
  const changePeriod = (next: Period) => {
    if (next === period) return;
    const activeDate = day?.date ?? selectedDate;
    setDate(activeDate);
    setSelectedDate(activeDate);
    setPeriod(next);
  };
  const selectPlanDate = (next: string) => {
    if (!days.some((item) => item.date === next)) setDate(next);
    setSelectedDate(next);
  };
  const changeMeal = (next: MealKey | 'all') => {
    if (next !== 'all') setLastMeal(next);
    setMealView(next);
  };
  return (
    <>
      <div className="r-scroll rc-plan-scroll" ref={scroll} inert={surface !== null}>
        <section className="rc-participants" aria-label="用餐人">
          <div className="rc-line">
            <h2>
              用餐人 <span>{people} 人</span>
            </h2>
            <Link className="rc-link" to={`${BASE}/family`}>
              {members.length ? '管理家人' : '添加家人'}
              <ChevronRight size={16} />
            </Link>
          </div>
          <div className="rc-diner-grid">
            {diners
              .filter((m) => excluded[m.id] !== 'removed')
              .map((m) => {
                const guest = m.id < SELF_DINER.id;
                return (
                  <DinerAvatarButton
                    key={m.id}
                    member={m}
                    guest={guest}
                    selected={!excluded[m.id]}
                    onToggle={() => include(m.id, excluded[m.id] ? undefined : 'out')}
                    onRemove={
                      guest
                        ? () => setGuests((current) => current.filter((d) => d.id !== m.id))
                        : m.id === SELF_DINER.id
                          ? undefined
                          : () => include(m.id, 'removed')
                    }
                  />
                );
              })}
            <button
              type="button"
              className="rc-diner-toggle rc-diner-add"
              ref={addGuestButton}
              aria-haspopup="dialog"
              aria-disabled={guests.length >= 12 || undefined}
              onClick={() => {
                if (guests.length < 12) setSurface('guest');
              }}
            >
              <span className="rc-diner-plus">
                <Plus size={23} />
              </span>
              <span className="rc-diner-name">添加客人</span>
            </button>
          </div>
          {guests.length >= 12 && <p className="rc-caption">本次最多添加 12 位客人。</p>}
          {removed.length > 0 && (
            <div className="rc-undo">
              <span>仅本次移除</span>
              {removed.map((m) => (
                <button key={m.id} type="button" aria-label={`重新加入${m.name}`} onClick={() => include(m.id)}>
                  <Plus size={15} />
                  {m.name}
                </button>
              ))}
            </div>
          )}
          <div className="rc-line rc-avoid">
            <p aria-live="polite">
              本次忌口：<b>{prefs.requested.join('、') || '未填写'}</b>
            </p>
            <button
              type="button"
              className="rc-link"
              aria-expanded={showExtra}
              onClick={() => setShowExtra(!showExtra)}
            >
              {showExtra ? '收起' : extra ? '修改' : '补充'}
            </button>
          </div>
          {showExtra && (
            <input
              aria-label="补充本次忌口"
              className="rc-input"
              value={extra}
              maxLength={80}
              placeholder="如：鸡蛋、牛奶、虾"
              onChange={(e) => setExtra(e.currentTarget.value)}
            />
          )}
        </section>
        <section aria-label="菜谱计划" ref={schedule}>
          <div className="rc-plan-controls">
            <IosSegmented
              className="rc-period"
              ariaLabel="生成周期"
              options={(Object.keys(periods) as Period[]).map((value) => ({ value, label: periods[value] }))}
              value={period}
              onChange={changePeriod}
            />
            {period === 'day' && <RecipeCalendar period={period} value={day?.date ?? date} onChange={selectPlanDate} />}
          </div>
          {error ? (
            <p className="rc-alert" role="alert">
              {error}
            </p>
          ) : (
            day && (
              <>
                {period !== 'day' && (
                  <PeriodOverview
                    key={period}
                    period={period}
                    days={days}
                    selected={day.date}
                    onChange={selectPlanDate}
                  />
                )}
                <DayMenu
                  key={day.date}
                  day={day}
                  mealView={mealView}
                  onMealView={changeMeal}
                  onCollapseMeals={() => changeMeal(lastMeal)}
                  onRefreshDish={swapDish}
                />
                <DayShopping
                  key={JSON.stringify([
                    day.date,
                    day.breakfast[0].name,
                    day.lunch.map((d) => d.name),
                    day.dinner.map((d) => d.name),
                    people,
                  ])}
                  day={day}
                  people={people}
                  open={shopping}
                  onClose={() => setShopping(false)}
                />
              </>
            )
          )}
        </section>
        <LeftoverSafety />
        <Link className="rc-link rc-shared-link" to={`${BASE}/shared`}>
          家庭 AI 周菜谱与冰箱食材
          <ChevronRight size={16} />
        </Link>
      </div>
      <div className="rc-plan-actions" ref={regenerateTrigger} inert={surface !== null}>
        <Button kind="ghost" disabled={!day} onClick={() => setShopping(true)}>
          <ListChecks size={19} />
          采购清单
        </Button>
        <Button disabled={!day} onClick={() => setSurface('regenerate')}>
          <RefreshCw size={17} />
          重新生成
        </Button>
      </div>
      {surface === 'guest' && <GuestSheet diners={diners} onAdd={addGuest} onClose={closeGuest} />}
      {surface === 'regenerate' && (
        <IosSheet className="rc-recipe-sheet" title="重新生成" onClose={closeRegenerate}>
          <div className="rc-sheet-options">
            <button type="button" onClick={() => regenerate()}>
              只重新生成当天 <ChevronRight size={16} />
            </button>
            {period !== 'day' && (
              <button type="button" onClick={() => setSurface('confirmPeriod')}>
                {periodLabel}重新生成 <ChevronRight size={16} />
              </button>
            )}
          </div>
          <p className="rc-caption rc-regenerate-note">重新生成会替换所选日期的菜单，包括已经单独换过的菜。</p>
        </IosSheet>
      )}
      {surface === 'confirmPeriod' && (
        <IosSheet className="rc-recipe-sheet" title={`重新生成${periodLabel}？`} onClose={closeRegenerate}>
          <p className="rc-text">会替换当前计划范围内的菜单，包括已单独换过的菜。其他日期不会被改动。</p>
          <div className="rc-form-actions">
            <Button kind="ghost" onClick={() => setSurface('regenerate')}>
              返回
            </Button>
            <Button onClick={() => regenerate(true)}>确认重新生成</Button>
          </div>
        </IosSheet>
      )}
    </>
  );
}
