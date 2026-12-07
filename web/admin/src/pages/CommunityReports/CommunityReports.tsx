import { useCallback, useState } from 'react';
import { api } from '../../api/client';
import { Empty, Loading, PageHead, useLoad, useToast } from '../../components';

interface ReportRow {
  target_type: 'item' | 'talent';
  target_id: number;
  title: string;
  status: string;
  count: number;
  reasons: string[];
  latest_at: string;
}

const BASE = '/api/community/admin/reports';
const KIND: Record<string, string> = { item: '闲置', talent: '达人' };
const STATUS: Record<string, string> = {
  available: '在售',
  requested: '有人想要',
  agreed: '已谈好',
  sold: '已卖出',
  off: '已下架',
  active: '可约',
  pending: '待审核',
  paused: '暂停',
};

/** 社区举报（D-258）：闲置满 3 次自动下架；达人只提醒，点击判断 */
export default function CommunityReports() {
  const load = useCallback(() => api<ReportRow[]>(BASE), []);
  const [rows, reload, error] = useLoad<ReportRow[]>(load);
  const [busy, setBusy] = useState('');
  const toast = useToast();

  async function act(row: ReportRow, hide: boolean) {
    setBusy(`${row.target_type}-${row.target_id}`);
    try {
      await api(`${BASE}/${row.target_type}/${row.target_id}`, { method: 'POST', json: { hide } });
      toast(hide ? '已下架' : '已恢复');
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      setBusy('');
    }
  }

  return (
    <>
      <PageHead title="社区举报" sub="闲置被 3 人举报会自动下架；达人由物业判断" />
      {error && <Empty>没读出来：{error}</Empty>}
      {!rows && !error && <Loading />}
      {rows?.length === 0 && <Empty>没有待处理的举报</Empty>}
      {rows && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>对象</th>
              <th>名称</th>
              <th>当前状态</th>
              <th>举报次数</th>
              <th>原因</th>
              <th>最近一次</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.target_type}-${r.target_id}`}>
                <td>{KIND[r.target_type] || r.target_type}</td>
                <td>{r.title || `#${r.target_id}`}</td>
                <td>{STATUS[r.status] || r.status || '—'}</td>
                <td>{r.count}</td>
                <td>{r.reasons.join('、')}</td>
                <td>{r.latest_at.slice(5, 16).replace('T', ' ')}</td>
                <td>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy === `${r.target_type}-${r.target_id}`}
                    onClick={() => act(r, true)}
                  >
                    下架
                  </button>{' '}
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busy === `${r.target_type}-${r.target_id}`}
                    onClick={() => act(r, false)}
                  >
                    恢复
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}
