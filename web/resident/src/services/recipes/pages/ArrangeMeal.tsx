import { CalendarPlus, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { IosSheet } from '../../../components';
import { type MealKey, weekday } from '../api';
import { type MenuVersion, mealHref } from '../meal-api';
import { type MenuDay, meals } from '../planner';
import './arrange-meal.css';

/** 日/周仍展示扁平菜品列表，选餐时才展开时段，不把用户送到整周或默认晚餐。 */
export function ArrangeMeal({ day, menu }: { day: MenuDay; menu?: MenuVersion }) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const label = weekday(day.date);
  return (
    <>
      <button
        type="button"
        className="rc-link rc-arrange"
        aria-label={`安排这顿饭，${day.date}`}
        aria-haspopup="dialog"
        disabled={!menu}
        onClick={() => setOpen(true)}
      >
        <CalendarPlus size={16} aria-hidden />
        安排这顿饭
      </button>
      {open && menu && (
        <IosSheet
          className="rc-recipe-sheet"
          title="安排这顿饭"
          subtitle={`${label.w} · ${label.md}　选择要带入家庭规划的菜单`}
          onClose={() => setOpen(false)}
        >
          <div className="rc-sheet-options rc-plan-slot">
            {(Object.keys(meals) as MealKey[]).map((slot) => (
              <button
                type="button"
                key={slot}
                onClick={() => {
                  setOpen(false);
                  navigate(mealHref({ ...menu, date: day.date, slot }));
                }}
              >
                <span>
                  <strong>{meals[slot]}</strong>
                  <small>{day[slot].map((dish) => dish.name).join('、')}</small>
                </span>
                <ChevronRight size={16} aria-hidden />
              </button>
            ))}
          </div>
        </IosSheet>
      )}
    </>
  );
}
