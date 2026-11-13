import { useParams } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { childBook, childBooks } from '../api';
import { BookTile, Reader } from './parts';
import { Quiz } from './Quiz';

/** 家长看孩子的书架。 */
export default function Shelf() {
  const childId = Number(useParams().id);
  const [data, reload, error] = useLoad(() => childBooks(childId), [childId]);
  return (
    <div className="r-page pb-page-root">
      <NavBar title={data ? `${data.child.nickname}的书架` : '书架'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Loading variant="grid" />
        ) : data.books.length === 0 ? (
          <Empty>书架还是空的。</Empty>
        ) : (
          <div className="pb-shelf">
            {data.books.map((b) => (
              <BookTile key={b.id} b={b} to={`/s/picturebook/child/${childId}/b/${b.id}`} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** 家长读一本书（只读）：孩子答过的题显示对错。 */
export function ShelfBook() {
  const params = useParams();
  const childId = Number(params.id);
  const id = Number(params.bid);
  const [b, reload, error] = useLoad(() => childBook(childId, id), [childId, id]);
  return (
    <div className="r-page pb-page-root">
      <NavBar title={b ? b.title : '绘本'} />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !b ? (
          <Loading />
        ) : !b.pages?.length ? (
          <Empty>{b.error || '这本书还没做好'}</Empty>
        ) : (
          <Reader
            book={b}
            end={
              b.answers?.length ? (
                <Quiz questions={b.questions ?? []} answered={b.answers} />
              ) : (
                <div className="pb-wait">孩子还没答读后问题</div>
              )
            }
          />
        )}
      </div>
    </div>
  );
}
