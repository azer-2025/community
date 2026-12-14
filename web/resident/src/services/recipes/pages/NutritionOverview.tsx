import { Activity, ChevronRight, Flame, Moon, Sun, Sunrise } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IosSheet } from '../../../components';
import { weekday } from '../api';
import { totals } from '../cookbook';
import { allDishes, type MenuDay, meals } from '../planner';
import '../nutrition-compact.css';

const mealKeys = ['breakfast', 'lunch', 'dinner'] as const;
const icons = { breakfast: Sunrise, lunch: Sun, dinner: Moon } as const;
const nutrientRows = [
  ['protein', '蛋白质'],
  ['carbs', '碳水'],
  ['fat', '脂肪'],
] as const;
const number = new Intl.NumberFormat('zh-CN');

export default function NutritionOverview({ day }: { day: MenuDay }) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLDivElement>(null);
  const nutrition = totals(allDishes(day));
  const energy = mealKeys.map((key) => ({ key, kcal: totals(day[key]).kcal }));
  const energyPerDay = energy.reduce((sum, entry) => sum + entry.kcal, 0);
  const { md, w } = weekday(day.date);
  const [month, date] = md.split('.');

  useEffect(() => {
    if (!open) return;
    const sheet = detail.current?.closest('[role="dialog"]');
    const dismiss = sheet?.querySelector<HTMLButtonElement>('.ap-sheet-x');
    dismiss?.focus({ preventScroll: true });
  }, [open]);
  const close = () => {
    setOpen(false);
    requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
  };

  const total = (
    <p className="rc-health-total">
      <strong>{number.format(nutrition.kcal)}</strong>
      <span>kcal</span>
    </p>
  );
  const breakdown = (
    <ul className="rc-health-breakdown" aria-label="各餐热量">
      {energy.map(({ key, kcal }) => {
        const Icon = icons[key];
        return (
          <li key={key} className={`meal-${key}`}>
            <span>
              <Icon size={14} aria-hidden="true" />
              {meals[key]}
            </span>
            <b>
              {number.format(kcal)} <small>kcal</small>
            </b>
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      <section className="rc-health rc-health-compact" aria-label="当天营养" aria-live="polite">
        <div className="rc-health-summary">
          <div>
            <div className="rc-health-label">
              <Flame size={17} aria-hidden="true" />
              <time dateTime={day.date}>
                {month}月{date}日 {w}
              </time>
              · 每人估算
            </div>
            {total}
          </div>
          <button
            type="button"
            ref={trigger}
            className="rc-health-more"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen(true)}
          >
            <span>
              营养详情 <ChevronRight size={14} aria-hidden="true" />
            </span>
          </button>
        </div>
        {energyPerDay > 0 && (
          <div className="rc-energy-bar" aria-hidden="true">
            {energy.map(
              ({ key, kcal }) => kcal > 0 && <span key={key} className={`meal-${key}`} style={{ flexGrow: kcal }} />,
            )}
          </div>
        )}
        {breakdown}
      </section>
      {open && (
        <IosSheet className="rc-recipe-sheet rc-nutrition-sheet" title="营养详情" onClose={close}>
          <div className="rc-health" ref={detail}>
            <div className="rc-health-hero">
              <div className="rc-health-copy">
                <span className="rc-health-label">
                  <Flame size={15} aria-hidden="true" /> 营养概览
                </span>
                <h2>
                  当天热量 <span>每人估算</span>
                </h2>
                {total}
                <time dateTime={day.date}>
                  {md} · {w}
                </time>
              </div>
              <svg className="rc-health-ring" viewBox="0 0 96 96" aria-hidden="true">
                <circle cx="48" cy="48" r="37" className="rc-health-ring-track" />
                {energy.map(({ key, kcal }, index) => {
                  const fraction = energyPerDay ? (kcal / energyPerDay) * 100 : 0;
                  if (!fraction) return null;
                  const prior = energy.slice(0, index).reduce((sum, part) => sum + part.kcal, 0);
                  const gap = Math.min(3.2, fraction / 3);
                  return (
                    <circle
                      key={key}
                      cx="48"
                      cy="48"
                      r="37"
                      pathLength={100}
                      transform="rotate(-90 48 48)"
                      className={`rc-health-ring-part meal-${key}`}
                      strokeDasharray={`${fraction - gap} 100`}
                      strokeDashoffset={-(prior / energyPerDay) * 100 - gap / 2}
                    />
                  );
                })}
                <path className="rc-health-wave" d="M31 50h9l4-9 6 15 4-8h10" />
              </svg>
            </div>
            {breakdown}
            <div className="rc-health-nutrients">
              <h3>
                <Activity size={14} aria-hidden="true" /> 三大营养素
              </h3>
              <dl>
                {nutrientRows.map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>
                      {nutrition[key].toFixed(1)} <small>g</small>
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </IosSheet>
      )}
    </>
  );
}
