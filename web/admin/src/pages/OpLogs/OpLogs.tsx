import { Search } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import type { OperationLogPage } from '../../api/staff';
import { Badge, Empty, Loading, PageHead, Pager, type Tone, useLoad } from '../../components';
import { fmtTime } from '../../format';
import './oplogs.css';

const PAGE_SIZE = 30;

const TONE: Record<string, Tone> = {
  ticket_assign: 'blue',
  ticket_reassign: 'orange',
  ticket_close: 'gray',
  alert_handle: 'red',
  export: 'teal',
  password_reset: 'purple',
  password_change: 'purple',
};

/** 操作日志（B2-07、B2-08）：改派、关闭工单、处置告警、导出、账号变更都记在这里，只有平台管理员能看 */
export default function OpLogs() {
  const [action, setAction] = useState('');
  const [staffId, setStaffId] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);
  const [staff] = useLoad(() => api<{ id: number; name: string; username: string }[]>('/api/staff'));
  const [data, , error] = useLoad(() => {
    const params = new URLSearchParams({ action, q: query, page: String(page), size: String(PAGE_SIZE) });
    if (staffId) params.set('staff_id', staffId);
    if (start) params.set('start', start);
    if (end) params.set('end', end);
    return api<OperationLogPage>(`/api/staff/logs?${params}`);
  }, [action, staffId, start, end, query, page]);
  const filtered = Boolean(action || staffId || start || end || query);
  const pick = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    set(e.target.value);
    setPage(1);
  };

  return (
    <div className="page">
      <PageHead title="操作日志" sub="派单与改派、关闭工单、处置告警、导出数据、账号变更，谁在什么时间做的都记在这里" />
      <div className="toolbar">
        <select className="input sm" value={action} onChange={pick(setAction)} aria-label="动作">
          <option value="">全部动作</option>
          {data &&
            Object.entries(data.actions).map(([k, name]) => (
              <option key={k} value={k}>
                {name}
              </option>
            ))}
        </select>
        <select className="input sm" value={staffId} onChange={pick(setStaffId)} aria-label="操作人">
          <option value="">全部操作人</option>
          {staff?.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}（{s.username}）
            </option>
          ))}
        </select>
        <span className="oplogs-dates">
          <input className="input sm" type="date" value={start} max={end || undefined} onChange={pick(setStart)} />
          <span className="muted">至</span>
          <input className="input sm" type="date" value={end} min={start || undefined} onChange={pick(setEnd)} />
        </span>
        <form
          className="search"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(q.trim());
            setPage(1);
          }}
        >
          <Search size={15} />
          <input placeholder="工单号 / 账号 / 详情，回车搜索" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>
      <div className="card">
        {error ? (
          <Empty>操作日志没有加载出来：{error}</Empty>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>{filtered ? '没有符合条件的操作记录' : '还没有操作记录'}</Empty>
        ) : (
          <>
            <table className="table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>动作</th>
                  <th>对象</th>
                  <th>详情</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((x) => (
                  <tr key={x.id}>
                    <td className="nowrap">{fmtTime(x.at, true)}</td>
                    <td className="nowrap">
                      <strong>{x.staff}</strong>
                    </td>
                    <td className="nowrap">
                      <Badge tone={TONE[x.action] ?? 'brand'}>{x.action_name}</Badge>
                    </td>
                    <td className="nowrap">{x.target}</td>
                    <td className="oplogs-detail">{x.detail || <span className="muted">—</span>}</td>
                    <td className="mono-soft nowrap">{x.ip || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager page={page} size={PAGE_SIZE} total={data.total} onChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
