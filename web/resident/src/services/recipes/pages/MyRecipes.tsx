import { ChevronRight, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { BASE, getMyRecipes } from '../api';

export default function MyRecipes() {
  const [query, setQuery] = useSearchParams();
  const page = Math.max(1, Math.min(100_000, Math.trunc(Number(query.get('page'))) || 1));
  return <RecipeList key={page} page={page} go={(n) => setQuery(n === 1 ? {} : { page: String(n) })} />;
}

function RecipeList({ page, go }: { page: number; go: (page: number) => void }) {
  const [data, reload, error] = useLoad(() => getMyRecipes(page), [page]);
  return (
    <div className="r-page rc-page">
      <NavBar title="我的菜谱" />
      <div className="r-scroll rc-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Skeleton className="r-card">
            <Sk w="65%" h={22} />
            <Sk w="35%" h={16} style={{ marginTop: 10 }} />
          </Skeleton>
        ) : data.items.length === 0 ? (
          <Empty>{page > 1 ? '这一页暂无菜谱' : '还没有自建菜谱'}</Empty>
        ) : (
          <div className="rc-list">
            {data.items.map((recipe) => (
              <Link key={recipe.id} to={`${BASE}/mine/${recipe.id}`} className="rc-row rc-recipe-link">
                <div className="rc-row-main">
                  <b>{recipe.name}</b>
                  <small>{recipe.servings} 份</small>
                </div>
                <ChevronRight size={18} />
              </Link>
            ))}
          </div>
        )}
        {data && (page > 1 || data.has_more) && (
          <div className="r-card rc-form-actions">
            <Button kind="ghost" disabled={page === 1} onClick={() => go(page - 1)}>
              上一页
            </Button>
            <Button kind="ghost" disabled={!data.has_more} onClick={() => go(page + 1)}>
              下一页
            </Button>
          </div>
        )}
      </div>
      <div className="rc-actions">
        <Link className="r-btn primary" to={`${BASE}/mine/new`}>
          <Plus size={20} />
          新建菜谱
        </Link>
      </div>
    </div>
  );
}
