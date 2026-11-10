import { Search } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { Brief } from '../../api/types';
import { Card, Empty, LoadError, Loading, PageHead, Pager, useLoad } from '../../components/ui';
import { dt } from '../../format';
import { useSession } from '../../session';

interface Log {
  id: number;
  module: string;
  module_name: string;
  action: string;
  target: string;
  detail: string;
  actor: Brief | null;
  at: string;
}

/** 审计日志：上线、修改、下线、巡检、工单操作全部留痕。 */
export default function Audit() {
  const { meta } = useSession();
  const [mod, setMod] = useState('');
  const [actor, setActor] = useState('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const size = 30;
  const { data, error, reload } = useLoad(
    () =>
      api<{ total: number; items: Log[] }>(
        `/api/tenants/audit?${new URLSearchParams({ page: String(page), size: String(size), ...(mod ? { module_name: mod } : {}), ...(actor ? { actor_id: actor } : {}), ...(q ? { q } : {}) })}`,
      ),
    [mod, actor, q, page],
  );
  if (error) return <LoadError error={error} onRetry={reload} />;
  return (
    <div className="page">
      <PageHead title="审计日志" sub="所有上线、修改、下线、巡检、工单、应急操作都留痕，满足社区政务审计要求" />
      <Card flush>
        <div className="toolbar">
          <select
            className="select w-auto"
            value={mod}
            onChange={(e) => {
              setMod(e.target.value);
              setPage(1);
            }}
            aria-label="模块"
          >
            <option value="">全部模块</option>
            {Object.entries(meta.modules).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            className="select w-auto"
            value={actor}
            onChange={(e) => {
              setActor(e.target.value);
              setPage(1);
            }}
            aria-label="操作人"
          >
            <option value="">全部人员</option>
            {meta.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
          <span className="grow" />
          <div className="search" style={{ width: 240 }}>
            <Search size={15} />
            <input
              className="input"
              placeholder="操作、对象、详情"
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>
        {!data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>没有记录</Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>时间</th>
                    <th>操作人</th>
                    <th>模块</th>
                    <th>操作</th>
                    <th>对象</th>
                    <th>详情</th>
                  </tr>
                </thead>
                <tbody>
                  {data.items.map((l) => (
                    <tr key={l.id}>
                      <td className="nowrap muted num">{dt(l.at, true)}</td>
                      <td className="nowrap">{l.actor?.name ?? '系统'}</td>
                      <td className="nowrap">{l.module_name}</td>
                      <td className="nowrap">
                        <span className={`tag ${/关停|停用|删除|下线/.test(l.action) ? 'danger' : ''}`}>
                          {l.action}
                        </span>
                      </td>
                      <td style={{ maxWidth: 260 }}>{l.target}</td>
                      <td className="sub small" style={{ maxWidth: 360 }}>
                        {l.detail || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager page={page} size={size} total={data.total} onPage={setPage} />
          </>
        )}
      </Card>
    </div>
  );
}
