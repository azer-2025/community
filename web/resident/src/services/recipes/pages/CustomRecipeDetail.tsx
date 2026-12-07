import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, deleteMyRecipe, getMyRecipe, UNITS } from '../api';
import { NutritionCard } from '../NutritionCard';

export default function CustomRecipeDetail() {
  const { id = '' } = useParams();
  const [recipe, reload, error] = useLoad(() => getMyRecipe(id), [id]);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const navigate = useNavigate();

  const remove = async () => {
    if (!recipe || !window.confirm(`删除「${recipe.name}」？`)) return;
    setBusy(true);
    try {
      await deleteMyRecipe(id);
      navigate(`${BASE}/mine`, { replace: true });
    } catch (e) {
      setBusy(false);
      toast(e instanceof Error ? e.message : '删除失败，请再试', 'err');
    }
  };

  return (
    <div className="r-page rc-page">
      <NavBar title={recipe?.name ?? '菜谱详情'} />
      <div className="r-scroll rc-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !recipe ? (
          <Skeleton className="r-card">
            <Sk w="80%" h={28} />
          </Skeleton>
        ) : (
          <>
            <NutritionCard nutrition={recipe.nutrition} />
            <section className="r-card">
              <h2 className="rc-title">用料</h2>
              <ul className="rc-custom-ingredients">
                {recipe.ingredients.map((item, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 只读食材列表按原顺序展示，同名食材也允许出现
                  <li key={index}>
                    <span>{item.name}</span>
                    <span>
                      {item.amount} {UNITS[item.unit]}
                      {item.grams && `（${item.grams} 克）`}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="r-card">
              <h2 className="rc-title">做法</h2>
              <ol className="rc-steps">
                {recipe.steps.map((step, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 只读做法按原顺序展示，重复步骤是合法输入
                  <li key={index}>{step}</li>
                ))}
              </ol>
            </section>
          </>
        )}
      </div>
      {recipe && !error && (
        <div className="rc-actions">
          <Button kind="danger" loading={busy} onClick={remove}>
            删除菜谱
          </Button>
          <Link className="r-btn primary" to={`${BASE}/mine/${id}/edit`}>
            编辑菜谱
          </Link>
        </div>
      )}
    </div>
  );
}
