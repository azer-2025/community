import { CalendarPlus, Copy, Flame, Play, RefreshCw, Store } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppleDisclosure, Button, IosCheck, IosSheet, useToast } from '../../../components';
import { sendToFamilyPlan, sendToSelect } from '../../../lib/link-bus';
import type { MealKey } from '../api';
import { type Dish, type Food, foods, type Nutrition } from '../cookbook';
import type { MenuVersion } from '../meal-api';
import { type BoughtAmounts, type MenuDay, meals, shoppingList } from '../planner';
import { ArrangeMeal } from './ArrangeMeal';

const mealKeys = Object.keys(meals) as MealKey[];
function Macros({ data }: { data: Nutrition }) {
  return (
    <span className="rc-macros">
      <span>
        蛋白质 <b>{data.protein.toFixed(1)} g</b>
      </span>
      <span>
        碳水 <b>{data.carbs.toFixed(1)} g</b>
      </span>
      <span>
        脂肪 <b>{data.fat.toFixed(1)} g</b>
      </span>
    </span>
  );
}

export function DayMenu({
  day,
  dateLabel,
  menu,
  allowPlanning,
  swappingSlot,
  swappedSlot,
  onRefreshDish,
}: {
  day: MenuDay;
  dateLabel?: string;
  menu?: MenuVersion;
  allowPlanning?: boolean;
  swappingSlot?: string | null;
  swappedSlot?: string | null;
  onRefreshDish: (meal: MealKey, index: number) => void;
}) {
  const [dishView, setDishView] = useState<{ mode: 'detail' | 'method'; dish: Dish }>();
  const dish = dishView?.mode === 'detail' ? dishView.dish : undefined;
  return (
    <>
      <section className="rc-flat-day" aria-label={dateLabel ?? '当天全部菜品'} data-date={day.date}>
        {allowPlanning ? (
          <div className="rc-date-action">
            {dateLabel ? (
              <h3>
                <time dateTime={day.date}>{dateLabel}</time>
              </h3>
            ) : (
              <h2>当天菜单</h2>
            )}
            <ArrangeMeal day={day} menu={menu} />
          </div>
        ) : (
          dateLabel && (
            <h3>
              <time dateTime={day.date}>{dateLabel}</time>
            </h3>
          )
        )}
        <div className="rc-flat-dishes">
          {mealKeys.flatMap((key) =>
            day[key].map((recipe, index) => {
              const slotKey = `${day.date}:${key}:${index}`;
              const isSwapping = swappingSlot === slotKey;
              const isSwapped = swappedSlot === slotKey;
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: preserve focus on the same slot when swapping a dish
                <div
                  className={`rc-dish-row${isSwapping ? ' is-swapping' : ''}${isSwapped ? ' is-swapped' : ''}`}
                  key={key + '-' + index}
                >
                  <div className="rc-dish-body">
                    <span className="rc-dish-info">
                      <span className="rc-dish-title">
                        <button
                          type="button"
                          className="rc-dish-open"
                          aria-haspopup="dialog"
                          disabled={isSwapping}
                          onClick={() => setDishView({ mode: 'detail', dish: recipe })}
                        >
                          <strong>{recipe.name}</strong>
                        </button>
                        <button
                          type="button"
                          className="rc-dish-play"
                          title="查看做法"
                          aria-label={'查看' + recipe.name + '做法'}
                          aria-haspopup="dialog"
                          disabled={isSwapping}
                          onClick={() => setDishView({ mode: 'method', dish: recipe })}
                        >
                          <Play size={12} fill="currentColor" aria-hidden="true" />
                        </button>
                      </span>
                      <span className="rc-dish-energy">
                        <Flame size={15} aria-hidden="true" />
                        {recipe.nutrition.kcal} <small>kcal</small>
                      </span>
                    </span>
                    <Macros data={recipe.nutrition} />
                  </div>
                  <button
                    type="button"
                    className="rc-dish-swap"
                    aria-label={'更换' + recipe.name}
                    aria-busy={isSwapping || undefined}
                    disabled={isSwapping}
                    onClick={() => onRefreshDish(key, index)}
                  >
                    <span>
                      <RefreshCw size={14} className={isSwapping ? 'rc-swap-spin' : undefined} aria-hidden="true" />
                      {isSwapping ? '换菜中' : '换菜'}
                    </span>
                  </button>
                </div>
              );
            }),
          )}
        </div>
      </section>
      {dishView?.mode === 'method' && (
        <IosSheet
          className="rc-recipe-sheet rc-dish-sheet rc-method-sheet"
          title={dishView.dish.name + ' · 做法'}
          onClose={() => setDishView(undefined)}
        >
          <div className="rc-recipe-detail">
            <p>{dishView.dish.method}</p>
          </div>
        </IosSheet>
      )}
      {dish && (
        <IosSheet
          className="rc-recipe-sheet rc-dish-sheet"
          title={dish.name}
          subtitle={`每人一份 · 约 ${dish.nutrition.kcal} kcal`}
          onClose={() => setDishView(undefined)}
        >
          <div className="rc-recipe-detail">
            <Macros data={dish.nutrition} />
            <h3>用料 · 生重</h3>
            <div className="rc-ings">
              {dish.ingredients.map(([key, g]) => (
                <div key={key} className="rc-line">
                  <span>{foods[key][0]}</span>
                  <b>{g} g</b>
                </div>
              ))}
            </div>
            <h3>做法</h3>
            <p>{dish.method}</p>
            <p className="rc-caption">用水量可自调。额外调料不计入估算，若有过敏请另核对配料和交叉接触。</p>
          </div>
        </IosSheet>
      )}
    </>
  );
}

export function DayShopping({
  days,
  people,
  bought,
  onBought,
  open,
  onClose,
}: {
  days: MenuDay[];
  people: number;
  bought: BoughtAmounts;
  onBought: (key: Food, grams: number) => void;
  open: boolean;
  onClose: () => void;
}) {
  const toast = useToast();
  const list = shoppingList(days, people, bought);
  const pending = list.filter(({ remaining }) => remaining > 0);
  const isWeek = days.length > 1;
  const start = days[0]?.date;
  const end = days[days.length - 1]?.date;
  const range = isWeek ? `${start} – ${end}` : start;
  const navigate = useNavigate();
  const pendingNames = pending.map(({ key }) => foods[key][0]);
  const copy = async () => {
    const text = pending.map(({ key, remaining }) => `${foods[key][0]} ${remaining} g`).join('、');
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制未勾选的食材');
    } catch {
      toast('未能复制，请截图保存', 'err');
    }
  };
  const goSelect = () => {
    onClose();
    sendToSelect(navigate, {
      items: pendingNames,
      source: { kind: 'link', label: '智能菜谱', to: '/s/recipes/' },
    });
  };
  const goPlan = () => {
    const summary = pending.map(({ key, remaining }) => `${foods[key][0]} ${remaining}g`).join('、');
    onClose();
    sendToFamilyPlan(navigate, {
      title: isWeek ? '本周采买与做饭' : '今日采买与做饭',
      planOn: start,
      content: summary ? `待备食材（${people}人份）：${summary}` : `${people}人份菜谱已备齐，按计划准备做饭。`,
      source: { kind: 'link', label: '智能菜谱', to: '/s/recipes/' },
    });
  };
  return (
    <IosSheet
      open={open}
      className="rc-recipe-sheet"
      title={isWeek ? '整周采购清单' : '当天采购清单'}
      subtitle={`${range} · 每日 ${people} 人份 · 待备 ${pending.length} 样`}
      onClose={onClose}
      footer={
        <div className="rc-buy-actions">
          <Button kind="ghost" onClick={goSelect}>
            <Store size={17} />
            社区优选
          </Button>
          <Button kind="ghost" onClick={goPlan}>
            <CalendarPlus size={17} />
            进家庭规划
          </Button>
          <Button onClick={copy} disabled={!pending.length}>
            <Copy size={17} />
            复制
          </Button>
        </div>
      }
    >
      <p className="rc-caption">按所选人数计算，备齐后勾选。换菜后保留已备数量，只补差额。</p>
      <div className="rc-shopping">
        {list.map(({ key, grams, remaining }) => (
          <IosCheck
            key={key}
            tone="blue"
            checked={remaining === 0}
            onChange={(checked) => onBought(key, checked ? grams : 0)}
          >
            <span className="rc-line">
              <span>{foods[key][0]}</span>
              <b>{remaining > 0 && remaining < grams ? `待补 ${remaining}` : grams} g</b>
            </span>
          </IosCheck>
        ))}
      </div>
      {isWeek && (
        <AppleDisclosure title="查看每日用量" compact className="rc-caption">
          {days.map((day) => (
            <p key={day.date}>
              <time dateTime={day.date}>{day.date}</time>：
              {shoppingList([day], people)
                .map(({ key, grams }) => `${foods[key][0]} ${grams} g`)
                .join('、')}
            </p>
          ))}
        </AppleDisclosure>
      )}
    </IosSheet>
  );
}
