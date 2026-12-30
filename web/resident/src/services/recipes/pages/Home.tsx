import {
  AlertCircle,
  CalendarDays,
  ChevronRight,
  ListChecks,
  Plus,
  RefreshCw,
  Refrigerator,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useResidentToken } from '../../../api/client';
import { Button, ErrorState, IosSheet, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import { BASE, getMembers, kitchenChanged, type MealKey, type Member, todayCn, weekday } from '../api';
import type { Dish } from '../cookbook';
import { arrange, type BoughtAmounts, datesFor, periods, replaceDish } from '../planner';
import { useMenuReference } from '../useMenuReference';
import { DayMenu, DayShopping } from './DayMenu';
import { DinerAvatarButton, GuestSheet, SELF_DINER } from './DiningPeople';
import LeftoverSafety from './LeftoverSafety';
import '../planner.css';

const planPeriods = ['day', 'week'] as const;
type PlanPeriod = (typeof planPeriods)[number];

export default function Home({ initialPeriod = 'day' }: { initialPeriod?: PlanPeriod }) {
  const token = useResidentToken();
  return <SessionHome key={token} initialPeriod={initialPeriod} />;
}

function SessionHome({ initialPeriod }: { initialPeriod: PlanPeriod }) {
  const navigate = useNavigate();
  const [members, reloadMembers, memberError] = useLoad(getMembers);
  useEffect(() => {
    const refresh = () => {
      reloadMembers();
    };
    kitchenChanged.addEventListener('change', refresh);
    return () => kitchenChanged.removeEventListener('change', refresh);
  }, [reloadMembers]);
  const menuItems: BillsMenuItem[] = [
    {
      key: 'family',
      label: '家人饮食情况',
      icon: <Users size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/family`),
    },
    {
      key: 'fridge',
      label: '冰箱里有什么',
      icon: <Refrigerator size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/fridge`),
    },
    {
      key: 'shared',
      label: '全家周菜谱',
      icon: <CalendarDays size={17} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/shared`),
    },
  ];
  return (
    <div className="r-page rc-page rc-planner bl-page">
      <BillsHeader title="智能菜谱" right={<BillsGlassMenu items={menuItems} ariaLabel="更多菜谱功能" />} />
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
type PlannerSurface = 'guest' | 'regenerate';
type DishChoices = Partial<Record<string, Partial<Record<MealKey, Partial<Record<number, Dish>>>>>>;
const mealKeys = ['breakfast', 'lunch', 'dinner'] as const;
function Planner({ members, initialPeriod }: { members: Member[]; initialPeriod: PlanPeriod }) {
  const [excluded, setExcluded] = useState<Partial<Record<number, Participation>>>({});
  const [guests, setGuests] = useState<Member[]>([]);
  const [surface, setSurface] = useState<PlannerSurface | null>(null);
  const regenerateTrigger = useRef<HTMLDivElement>(null);
  const nextGuest = useRef(-2);
  const addGuestButton = useRef<HTMLButtonElement>(null);
  const [extra, setExtra] = useState('');
  const [showExtra, setShowExtra] = useState(false);
  const [period, setPeriod] = useState<PlanPeriod>(initialPeriod);
  const [date, setDate] = useState(todayCn);
  const [dayVariants, setDayVariants] = useState<Partial<Record<string, number>>>({});
  const [shopping, setShopping] = useState(false);
  const [boughtByPeriod, setBoughtByPeriod] = useState<Record<string, BoughtAmounts>>({});
  const [choices, setChoices] = useState<DishChoices>({});
  const [generation, setGeneration] = useState(0);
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
  const day = days[0];
  const shoppingScope = `${period}:${date}`;
  const bought = boughtByPeriod[shoppingScope] ?? {};
  const menu = useMenuReference({ days, people, avoid: [...prefs.blocked].sort(), bought }, generation);
  const [swappingSlot, setSwappingSlot] = useState<string | null>(null);
  const [swappedSlot, setSwappedSlot] = useState<string | null>(null);
  const swapTimer = useRef<number | null>(null);
  const swappedTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (swapTimer.current) window.clearTimeout(swapTimer.current);
      if (swappedTimer.current) window.clearTimeout(swappedTimer.current);
    },
    [],
  );
  const swapDish = (target: (typeof days)[number], meal: MealKey, index: number) => {
    const slotKey = `${target.date}:${meal}:${index}`;
    if (swappingSlot === slotKey) return;
    const next = replaceDish(target, meal, index, prefs);
    if (!next) {
      toast('没有另一道符合本次忌口的同类菜，保留原菜。');
      return;
    }
    setSwappingSlot(slotKey);
    if (swapTimer.current) window.clearTimeout(swapTimer.current);
    swapTimer.current = window.setTimeout(() => {
      const dayKey = target.date;
      setChoices((current) => ({
        ...current,
        [dayKey]: {
          ...current[dayKey],
          [meal]: { ...current[dayKey]?.[meal], [index]: next },
        },
      }));
      setSwappingSlot(null);
      setSwappedSlot(slotKey);
      if (swappedTimer.current) window.clearTimeout(swappedTimer.current);
      swappedTimer.current = window.setTimeout(() => setSwappedSlot(null), 420);
      toast(`已换成「${next.name}」`);
    }, 420);
  };
  const include = (id: number, state?: Participation) => setExcluded((current) => ({ ...current, [id]: state }));
  const regenerate = (nextPeriod: PlanPeriod) => {
    if (!day) return;
    const start = todayCn();
    const dateKeys = new Set(datesFor(nextPeriod, start));
    setGeneration((current) => current + 1);
    setPeriod(nextPeriod);
    setDate(start);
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
          <div className="rc-plan-actions" ref={regenerateTrigger}>
            <Button kind="ghost" disabled={!day} onClick={() => setShopping(true)}>
              <ListChecks size={19} />
              采购清单
            </Button>
            <Button disabled={!day} onClick={() => setSurface('regenerate')}>
              <RefreshCw size={17} />
              重新生成
            </Button>
          </div>
        </section>
        <section aria-label="菜谱计划" ref={schedule}>
          {error ? (
            <div className="rc-alert" role="alert">
              <span className="rc-alert-ic" aria-hidden="true">
                <AlertCircle size={16} strokeWidth={2.2} />
              </span>
              <span className="rc-alert-tx">{error}</span>
            </div>
          ) : (
            day && (
              <>
                <section className="rc-course rc-flat-menu" aria-label={period === 'week' ? '整周菜单' : '当天菜单'}>
                  {period === 'week' ? <h2>整周菜单</h2> : !menu.enabled && <h2>当天菜单</h2>}
                  {menu.error && (
                    <div className="rc-line">
                      <p className="rc-caption" role="alert">
                        暂未同步到家庭规划：{menu.error}
                      </p>
                      <button type="button" className="rc-link" onClick={menu.retry}>
                        重试
                      </button>
                    </div>
                  )}
                  {(period === 'week' ? days : [day]).map((item) => {
                    const label = weekday(item.date);
                    return (
                      <DayMenu
                        key={item.date}
                        day={item}
                        dateLabel={period === 'week' ? `${label.w} · ${label.md}` : undefined}
                        allowPlanning={menu.enabled}
                        menu={menu.ref}
                        swappingSlot={swappingSlot}
                        swappedSlot={swappedSlot}
                        onRefreshDish={(meal, index) => swapDish(item, meal, index)}
                      />
                    );
                  })}
                </section>
                <DayShopping
                  days={days}
                  people={people}
                  bought={bought}
                  onBought={(key, grams) =>
                    setBoughtByPeriod((current) => ({
                      ...current,
                      [shoppingScope]: { ...current[shoppingScope], [key]: grams },
                    }))
                  }
                  open={shopping}
                  onClose={() => setShopping(false)}
                />
              </>
            )
          )}
        </section>
        <LeftoverSafety />
      </div>
      {surface === 'guest' && <GuestSheet diners={diners} onAdd={addGuest} onClose={closeGuest} />}
      {surface === 'regenerate' && (
        <IosSheet className="rc-recipe-sheet" title="重新生成" onClose={closeRegenerate}>
          <div className="rc-sheet-options">
            {planPeriods.map((value) => (
              <button key={value} type="button" onClick={() => regenerate(value)}>
                {periods[value]} <ChevronRight size={16} aria-hidden="true" />
              </button>
            ))}
          </div>
        </IosSheet>
      )}
    </>
  );
}
