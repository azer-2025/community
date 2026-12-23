import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/client';
import { getLogs, type LogItem, type LogPage } from '../../api/merchant';
import { Badge, Card, Empty, Loading, PageHead } from '../../components';
import { fmtTime } from '../../format';
import './logs.css';

export default function Logs() {
  const [data, setData] = useState<LogPage | null>(null);
  const [items, setItems] = useState<LogItem[]>([]);
  const [group, setGroup] = useState('');
  const [userId, setUserId] = useState<number | undefined>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    (before?: number, append = false) => {
      setLoading(true);
      getLogs({ group: group || undefined, user_id: userId, before })
        .then(
          (page) => {
            setData(page);
            setItems((list) => (append ? [...list, ...page.items] : page.items));
            setError('');
          },
          (e: unknown) => setError(e instanceof ApiError ? e.message : '日志没读出来'),
        )
        .finally(() => setLoading(false));
    },
    [group, userId],
  );

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="page">
      <PageHead title="操作日志" sub={`最近 ${data?.days ?? 90} 天店里谁改了什么、发了什么。日志不能改、不能删。`} />

      <Card>
        <div className="toolbar logs-toolbar">
          <label className="logs-filter">
            分组
            <select className="input sm" value={group} onChange={(e) => setGroup(e.target.value)}>
              <option value="">全部分组</option>
              {data?.groups.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>
          <label className="logs-filter">
            操作人
            <select
              className="input sm"
              value={userId ?? ''}
              onChange={(e) => setUserId(e.target.value ? Number(e.target.value) : undefined)}
            >
              <option value="">全部人</option>
              {data?.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}（{p.role}）
                </option>
              ))}
            </select>
          </label>
        </div>
      </Card>

      <Card pad={false} className="logs-card">
        {!data && !error ? (
          <Loading />
        ) : error ? (
          <Empty>
            {error}{' '}
            <button className="btn sm" onClick={() => load()}>
              重试
            </button>
          </Empty>
        ) : items.length === 0 ? (
          <Empty>还没有操作记录</Empty>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>动作</th>
                  <th>对象</th>
                  <th>内容</th>
                  <th>门店</th>
                </tr>
              </thead>
              <tbody>
                {items.map((l) => (
                  <tr key={l.id}>
                    <td className="nowrap">{fmtTime(l.created_at, true)}</td>
                    <td>
                      {l.who}
                      <div className="sub">{l.role}</div>
                    </td>
                    <td>
                      <Badge>{l.group}</Badge>
                      <div className="sub">{l.action_name}</div>
                    </td>
                    <td>{l.target || <span className="muted">—</span>}</td>
                    <td>{l.detail || <span className="muted">—</span>}</td>
                    <td>{l.store || <span className="muted">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && items.length > 0 && (
          <div className="logs-more">
            {data.next ? (
              <button className="btn" disabled={loading} onClick={() => load(data.next ?? undefined, true)}>
                {loading ? '加载中…' : '加载更早的'}
              </button>
            ) : (
              <span className="muted small">没有更早的了</span>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}
