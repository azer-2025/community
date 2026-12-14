import { ChevronRight, Copy, Flame, Moon, RefreshCw, Store, Sun, Sunrise } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, IosCheck, IosSegmented, IosSheet, useToast } from '../../../components';
import type { MealKey } from '../api';
import { type Dish, type Food, foods, type Nutrition, totals } from '../cookbook';
import { groceries, type MenuDay, meals } from '../planner';
import DishArtwork from './DishArtwork';
import NutritionOverview from './NutritionOverview';

const mealIcons = { breakfast: Sunrise, lunch: Sun, dinner: Moon };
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
  mealView,
  onMealView,
  onCollapseMeals,
  onRefreshDish,
}: {
  day: MenuDay;
  mealView: MealKey | 'all';
  onMealView: (meal: MealKey | 'all') => void;
  onCollapseMeals: () => void;
  onRefreshDish: (meal: MealKey, index: number) => void;
}) {
  const [dish, setDish] = useState<Dish>();
  return (
    <>
      <NutritionOverview day={day} />
      <div className="rc-meal-toolbar">
        <div className="rc-line">
          <h2>当天菜单</h2>
          <button
            type="button"
            className="rc-link"
            aria-expanded={mealView === 'all'}
            onClick={() => (mealView === 'all' ? onCollapseMeals() : onMealView('all'))}
          >
            {mealView === 'all' ? '收起三餐' : '展开三餐'}
          </button>
        </div>
        <IosSegmented<MealKey | 'all'>
          className={`rc-meal-view${mealView === 'all' ? ' is-overview' : ''}`}
          ariaLabel="查看哪一餐"
          options={mealKeys.map((value) => ({ value, label: meals[value] }))}
          value={mealView}
          onChange={onMealView}
        />
      </div>
      {(mealView === 'all' ? mealKeys : [mealView]).map((key) => {
        const Icon = mealIcons[key];
        const dishes = day[key];
        return (
          <section className="rc-course" key={key}>
            <div className="rc-line rc-meal-heading">
              <h2>
                <Icon size={20} className={`rc-time-${key}`} aria-hidden="true" />
                {meals[key]}
              </h2>
              {dishes.length > 1 && (
                <span className="rc-caption">
                  {dishes.length} 道 · 共 {totals(dishes).kcal} kcal
                </span>
              )}
            </div>
            {dishes.map((recipe, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: preserve keyboard focus when a dish is swapped
              <div className="rc-dish-row" key={index}>
                <button type="button" className="rc-dish-open" onClick={() => setDish(recipe)}>
                  <DishArtwork recipe={recipe} />
                  <span className="rc-dish-info">
                    <strong>
                      {recipe.name}
                      <ChevronRight size={15} aria-hidden="true" />
                    </strong>
                    <span className="rc-dish-energy">
                      <Flame size={15} aria-hidden="true" />
                      {recipe.nutrition.kcal} <small>kcal</small>
                    </span>
                  </span>
                  <Macros data={recipe.nutrition} />
                </button>
                <button
                  type="button"
                  className="rc-dish-swap"
                  aria-label={`更换${recipe.name}`}
                  onClick={() => onRefreshDish(key, index)}
                >
                  <span>
                    <RefreshCw size={14} aria-hidden="true" />
                    换菜
                  </span>
                </button>
              </div>
            ))}
          </section>
        );
      })}
      {dish && (
        <IosSheet
          className="rc-recipe-sheet rc-dish-sheet"
          title={dish.name}
          subtitle={`每人一份 · 约 ${dish.nutrition.kcal} kcal`}
          onClose={() => setDish(undefined)}
        >
          <div className="rc-recipe-detail">
            <div className="rc-dish-art-detail">
              <DishArtwork recipe={dish} />
              <small>菜品示意图 · 以配料表为准</small>
            </div>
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
  day,
  people,
  open,
  onClose,
}: {
  day: MenuDay;
  people: number;
  open: boolean;
  onClose: () => void;
}) {
  const [ready, setReady] = useState<Food[]>([]);
  const toast = useToast();
  const list = groceries(day, people);
  const pending = list.filter(([key]) => !ready.includes(key));
  const copy = async () => {
    const text = pending.map(([key, g]) => `${foods[key][0]} ${g} g`).join('、');
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制未勾选的食材');
    } catch {
      toast('未能复制，请截图保存', 'err');
    }
  };
  return (
    <IosSheet
      open={open}
      className="rc-recipe-sheet"
      title="当天采购清单"
      subtitle={`${day.date} · ${people} 人份 · 待备 ${pending.length} 样`}
      onClose={onClose}
      footer={
        <div className="rc-buy-actions">
          <Link className="r-btn ghost" to="/s/shops/" onClick={onClose}>
            <Store size={18} />
            周边好店
          </Link>
          <Button onClick={copy} disabled={!pending.length}>
            <Copy size={17} />
            复制待备
          </Button>
        </div>
      }
    >
      <p className="rc-caption">列出当天全部用量，备齐后勾选。仅本次有效。</p>
      <div className="rc-shopping">
        {list.map(([key, g]) => (
          <IosCheck
            key={key}
            tone="blue"
            checked={ready.includes(key)}
            onChange={(checked) =>
              setReady((current) => (checked ? [...current, key] : current.filter((k) => k !== key)))
            }
          >
            <span className="rc-line">
              <span>{foods[key][0]}</span>
              <b>{g} g</b>
            </span>
          </IosCheck>
        ))}
      </div>
    </IosSheet>
  );
}
