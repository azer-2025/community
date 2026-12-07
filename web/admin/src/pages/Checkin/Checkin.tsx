import { useCallback, useState } from 'react';
import { api } from '../../api/client';
import { Empty, Loading, PageHead, useLoad, useToast } from '../../components';

interface Notice {
  id: number;
  title: string;
  place: string;
  start_at: string | null;
  capacity: number;
  published: boolean;
}

interface Signup {
  resident_id: number;
  name: string;
  phone_tail: string;
  at: string;
  checked_in_at: string | null;
}

const BASE = '/api/notices';

/** 活动核销（D-256）：选一场活动，按名单点核销 */
export default function Checkin() {
  const load = useCallback(() => api<Notice[]>(`${BASE}?kind=activity`), []);
  const [list, , error] = useLoad<Notice[]>(load);
  const [current, setCurrent] = useState<Notice | null>(null);
  const [rows, setRows] = useState<Signup[]>([]);
  const [busy, setBusy] = useState(0);
  const toast = useToast();

  async function open(n: Notice) {
    setCurrent(n);
    try {
      setRows(await api<Signup[]>(`${BASE}/${n.id}/signups`));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err');
    }
  }

  async function checkin(n: Notice, residentId: number) {
    setBusy(residentId);
    try {
      await api(`${BASE}/${n.id}/signups/${residentId}/checkin`, { method: 'POST', json: {} });
      setRows(await api<Signup[]>(`${BASE}/${n.id}/signups`));
      toast('已核销');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      setBusy(0);
    }
  }

  return (
    <>
      <PageHead title="活动核销" sub="现场点名单核销，核销过的人不会重复记" />
      {error && <Empty>没读出来：{error}</Empty>}
      {!list && !error && <Loading />}
      {list?.length === 0 && <Empty>还没有活动；先去「通知与活动」发一场</Empty>}

      {list && list.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>活动</th>
              <th>地点</th>
              <th>开始</th>
              <th>名额</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((n) => (
              <tr key={n.id}>
                <td>{n.title}</td>
                <td>{n.place || '—'}</td>
                <td>{n.start_at ? n.start_at.slice(5, 16).replace('T', ' ') : '—'}</td>
                <td>{n.capacity || '不限'}</td>
                <td>
                  <button type="button" className="btn" onClick={() => open(n)}>
                    看名单
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {current && (
        <>
          <PageHead title={`${current.title} · 报名名单`} sub={`共 ${rows.length} 人`} />
          {rows.length === 0 && <Empty>还没有人报名</Empty>}
          {rows.length > 0 && (
            <table className="table">
              <thead>
                <tr>
                  <th>姓名</th>
                  <th>手机后四位</th>
                  <th>报名时间</th>
                  <th>签到</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.resident_id}>
                    <td>{s.name}</td>
                    <td>{s.phone_tail}</td>
                    <td>{s.at.slice(5, 16).replace('T', ' ')}</td>
                    <td>{s.checked_in_at ? s.checked_in_at.slice(11, 16) : '未签到'}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        disabled={busy === s.resident_id || Boolean(s.checked_in_at)}
                        onClick={() => checkin(current, s.resident_id)}
                      >
                        {s.checked_in_at ? '已核销' : '核销'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </>
  );
}
