import { useParams } from 'react-router-dom';
import { Empty, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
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
          <ShelfSkeleton />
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
          <ShelfBookSkeleton />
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

/** 家长看书架：两列封面（方形封面、书名、主题主角、读没读完），画两排 */
function ShelfSkeleton() {
  return (
    <Skeleton className="pb-shelf">
      {['72%', '58%', '64%', '50%'].map((w) => (
        <div key={w} className="pb-tile">
          <Sk w="100%" r={16} style={{ aspectRatio: '1' }} />
          <Sk w={w} h={15} r={5} style={{ marginTop: 2 }} />
          <Sk w="60%" h={12} />
          <Sk w={64} h={22} r={11} />
        </div>
      ))}
    </Skeleton>
  );
}

/** 家长读一本：方形插图、故事几行、两个朗读按钮、翻页 */
function ShelfBookSkeleton() {
  return (
    <Skeleton className="pb-reader">
      <div className="pb-page">
        <Sk w="100%" r={20} style={{ aspectRatio: '1' }} />
        <SkText widths={['94%', '88%', '40%']} size={20} gap={15} style={{ padding: '4px 0' }} />
        <div className="pb-tools">
          <Sk w={118} h={40} r={20} />
          <Sk w={132} h={40} r={20} />
        </div>
      </div>
      <div className="pb-nav">
        <Sk w={48} h={48} r="50%" />
        <Sk w={96} h={8} r={4} />
        <Sk w={48} h={48} r="50%" />
      </div>
    </Skeleton>
  );
}
