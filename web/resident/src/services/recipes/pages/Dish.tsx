import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, Pill, useLoad } from '../../../components';
import { getDish, getPlan } from '../api';
import { NutritionCard } from '../NutritionCard';
import { NavBar } from '../RecipeNavBar';

/** 单道菜做法：第一次看由 AI 写（十几秒），存起来下次直接看。 */
export default function Dish() {
  const { id = '' } = useParams();
  const name = useSearchParams()[0].get('name') ?? '';
  const [confirmed, setConfirmed] = useState('');
  const key = JSON.stringify([id, name]);
  const [result, reload, error] = useLoad(async () => {
    const stored = (await getPlan(id)).cooked.includes(name);
    return { key, dish: stored || confirmed === key ? await getDish(id, name) : null };
  }, [key, confirmed]);
  const dish = result?.key === key ? result.dish : undefined;
  return (
    <div className="r-page rc-page">
      <NavBar title={name || '做法'} />
      <div className="r-scroll rc-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : dish === null && confirmed !== key ? (
          <div className="r-card">
            <p className="rc-text">
              这道菜还没有保存做法。生成时会将菜名和同户全部家人的称呼、健康情况及忌口发送给外部模型，请先征得同意。
            </p>
            <div className="rc-form-actions">
              <Button onClick={() => setConfirmed(key)}>已获同意，生成做法</Button>
            </div>
          </div>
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
