import { useParams, useSearchParams } from 'react-router-dom';
import { ErrorState, NavBar, Pill, useLoad } from '../../../components';
import { getDish } from '../api';
import { NutritionCard } from '../NutritionCard';

/** 单道菜做法：第一次看由 AI 写（十几秒），存起来下次直接看。 */
export default function Dish() {
  const { id = '' } = useParams();
  const name = useSearchParams()[0].get('name') ?? '';
  const [dish, reload, error] = useLoad(() => getDish(id, name), [id, name]);
  return (
    <div className="r-page rc-page">
      <NavBar title={name || '做法'} />
      <div className="r-scroll rc-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !dish ? (
          <div className="r-card rc-wait">
            <span className="r-spinner" />
            正在写「{name}」的做法…
          </div>
        ) : (
          <>
            <NutritionCard nutrition={dish.nutrition} />
            <div className="r-card">
              <div className="rc-title">
                <span>用料</span>
                <Pill tone="blue">{dish.label}</Pill>
              </div>
              <div className="rc-ings">
                {dish.ingredients.map((i) => (
                  <Ing key={i.name} name={i.name} amount={i.amount} />
                ))}
              </div>
            </div>
            <div className="r-card">
              <div className="rc-title">做法</div>
              <ol className="rc-steps">
                {dish.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            {dish.tips && <div className="rc-tip">{dish.tips}</div>}
            <p className="rc-note">{dish.disclaimer}</p>
          </>
        )}
      </div>
    </div>
  );
}

function Ing({ name, amount }: { name: string; amount: string }) {
  return (
    <>
      <span>{name}</span>
      <span>{amount || '适量'}</span>
    </>
  );
}
