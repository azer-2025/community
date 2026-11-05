import { useState } from 'react';
import { api } from '../../api/client';
import type { GridVisit, GridVisitPage } from '../../api/grid';
import { Badge, Empty, Loading, PageHead, Pager, Segmented, useLoad } from '../../components';
import { fmtTime } from '../../format';
import { useSession } from '../../session';
import './grid.css';

const PAGE_SIZE = 20;

/** 网格走访（B2-63）：网格员看自己的走访记录和待跟进的事，物业管家看全部网格员的 */
export default function Grid() {
  const { me } = useSession();
  const [scope, setScope] = useState<'all' | 'todo'>('all');
  const [page, setPage] = useState(1);
  const [data, , error] = useLoad(
    () => api<GridVisitPage>(`/api/grid/visits?scope=${scope}&page=${page}&size=${PAGE_SIZE}`),
    [scope, page],
  );
  const mine = me.role === 'grid';
  return (
    <div className="page">
      <PageHead
        title="网格走访"
        sub={mine ? '你走访过的住户、居民的诉求和要跟进的事' : '各网格员走访过的住户、居民的诉求和要跟进的事'}
      />
      <div className="toolbar">
        <Segmented
          value={scope}
          onChange={(v) => {
            setScope(v);
            setPage(1);
          }}
          options={[
            { value: 'all', label: '全部走访' },
            { value: 'todo', label: data ? `待跟进 ${data.todo}` : '待跟进' },
          ]}
        />
      </div>
      <div className="card">
        {error ? (
          <Empty>走访记录没有加载出来：{error}</Empty>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>{scope === 'todo' ? '没有要跟进的事' : '还没有走访记录'}</Empty>
        ) : (
          <>
            <ul className="grid-visits">
              {data.items.map((v) => (
                <Visit key={v.id} v={v} showStaff={!mine} />
              ))}
            </ul>
            <Pager page={page} size={PAGE_SIZE} total={data.total} unit="次走访" onChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}

function Visit({ v, showStaff }: { v: GridVisit; showStaff: boolean }) {
  return (
    <li className="grid-visit">
      <div className="grid-visit-when">
        <strong>{fmtTime(v.visited_at)}</strong>
        <Badge tone="pink">{v.topic || '走访'}</Badge>
      </div>
      <div className="grid-visit-body">
        <div className="grid-visit-who">
          <strong>{v.house}</strong>
          <span className="muted">
            {v.resident || '没见到人'}
            {showStaff && ` · 网格员 ${v.staff}`}
          </span>
        </div>
        {v.notes && <p>{v.notes}</p>}
        {v.needs && (
          <p>
            <span className="grid-visit-label">诉求</span>
            {v.needs}
          </p>
        )}
        {v.follow_up && (
          <p className="grid-visit-todo">
            <span className="grid-visit-label">待办</span>
            {v.follow_up}
            {v.done_at ? (
              <Badge tone="green" dot>
                {fmtTime(v.done_at)} 已跟进
              </Badge>
            ) : v.overdue ? (
              <Badge tone="red" dot>
                {v.follow_up_on?.slice(5)} 到期，已逾期
              </Badge>
            ) : (
              <Badge tone="orange" dot>
                {v.follow_up_on?.slice(5)} 前跟进
              </Badge>
            )}
          </p>
        )}
      </div>
    </li>
  );
}
