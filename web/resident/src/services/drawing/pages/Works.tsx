import { useState } from 'react';
import { Empty, ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { BillsHeader } from '../../bills/BillsUi';
import { listWorks, type WorkKind } from '../api';
import { WorkThumb } from '../parts';

const TABS: { kind: WorkKind | ''; label: string }[] = [
  { kind: '', label: '全部' },
  { kind: 'avatar', label: '头像' },
  { kind: 'card', label: '贺卡' },
  { kind: 'animate', label: '动画' },
];
const PAGE_SIZE = 60;

/** 我的作品：按类型筛，新的在前。 */
export default function Works() {
  const [kind, setKind] = useState<WorkKind | ''>('');
  const [page, setPage] = useState(1);
  const [data, reload, error] = useLoad(() => listWorks(kind, page, PAGE_SIZE), [kind, page]);
  const count = (k: WorkKind | '') =>
    data ? (k ? data.counts[k] : Object.values(data.counts).reduce((a, b) => a + b, 0)) : null;
  const pages = data ? Math.ceil(data.total / PAGE_SIZE) : 1;
  return (
    <div className="r-page">
      <BillsHeader title="我的作品" />
      <div className="dr-tabs" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.label}
            role="tab"
            aria-selected={t.kind === kind}
            className={t.kind === kind ? 'on' : ''}
            onClick={() => {
              setKind(t.kind);
              setPage(1);
            }}
          >
            {t.label}
            {count(t.kind) != null && <small>{count(t.kind)}</small>}
          </button>
        ))}
      </div>
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <WorksSkeleton />
        ) : data.items.length === 0 ? (
          <Empty>还没有作品</Empty>
        ) : (
          <>
            <div className="dr-grid">
              {data.items.map((w) => (
                <WorkThumb key={w.id} work={w} />
              ))}
            </div>
            {pages > 1 && (
              <div className="dr-pager">
                <button disabled={page <= 1} onClick={() => setPage(page - 1)}>
                  上一页
                </button>
                <span>
                  {page} / {pages}
                </span>
                <button disabled={page >= pages} onClick={() => setPage(page + 1)}>
                  下一页
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 作品列表还没回来：筛选标签照常，下面三列方图铺满一屏（五行） */
function WorksSkeleton() {
  return (
    <Skeleton className="dr-grid">
      {Array.from({ length: 15 }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位方块
        <Sk key={i} w="100%" r={12} className="dr-sk-square" />
      ))}
    </Skeleton>
  );
}
