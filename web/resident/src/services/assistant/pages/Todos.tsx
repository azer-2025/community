import { ListTodo } from 'lucide-react';
import { Link } from 'react-router-dom';
import { ErrorState, NavBar, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, getTodos, type Item, setDone } from '../api';
import { ItemRow, ItemRowSk } from '../parts';

/** 全部待办：没做完的按日子排（没定日子的在后），做完的最近 30 条。 */
export default function Todos() {
  const [data, reload, error] = useLoad(getTodos);
  const toast = useToast();
  const toggle = async (item: Item) => {
    try {
      await setDone(item.id, !item.done);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <div className="r-page as-page">
      <NavBar title="全部待办" right={<Link to={`${BASE}/new?kind=todo`}>添加</Link>} />
      <div className="r-scroll as-scroll flat">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <TodosSkeleton />
        ) : !data.open.length && !data.done.length ? (
          <div className="as-empty as-in">
            <span>
              <ListTodo size={28} strokeWidth={1.6} />
            </span>
            <b>还没有待办</b>
            <p>在首页说一句「周五前交社保材料」，就能记成一条待办。</p>
            <Link to={`${BASE}/new?kind=todo`} className="r-btn">
              添加待办
            </Link>
          </div>
        ) : (
          <>
            <div className="as-sec">
              <h3>
                没做完<em>{data.open.length}</em>
              </h3>
            </div>
            {data.open.length ? (
              <div className="as-list">
                {data.open.map((it, k) => (
                  <ItemRow key={it.id} item={it} i={k} onToggle={toggle} />
                ))}
              </div>
            ) : (
              <p className="as-blank">都做完啦</p>
            )}
            {data.done.length > 0 && (
              <>
                <div className="as-sec">
                  <h3>
                    做完了<em>{data.done.length}</em>
                  </h3>
                </div>
                <div className="as-list">
                  {data.done.map((it, k) => (
                    <ItemRow key={it.id} item={it} i={k} onToggle={toggle} />
                  ))}
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 全部待办骨架：「没做完」标题 + 四条带勾选圈的待办，「做完了」标题 + 两条 */
function TodosSkeleton() {
  return (
    <Skeleton>
      <div className="as-sec">
        <h3>没做完</h3>
      </div>
      <div className="as-list">
        <ItemRowSk check todo title="44%" note="40%" />
        <ItemRowSk check todo title="52%" />
        <ItemRowSk check todo title="36%" note="50%" />
        <ItemRowSk check todo title="48%" />
      </div>
      <div className="as-sec">
        <h3>做完了</h3>
      </div>
      <div className="as-list">
        <ItemRowSk check todo title="40%" />
        <ItemRowSk check todo title="30%" />
      </div>
    </Skeleton>
  );
}
