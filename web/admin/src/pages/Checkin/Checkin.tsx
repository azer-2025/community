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
  signup_count: number;
  waitlist_count: number;
  checked_count: number;
}

interface Signup {
  waitlisted: boolean;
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
  const [list, reloadList, error] = useLoad<Notice[]>(load, [], true);
  const [id, select] = useState<number>();
  const current = list?.find((n) => n.id === id && n.published);
  const [result, refresh, failed] = useLoad(
    async () => {
      if (!current) return;
      return { id: current.id, rows: await api<Signup[]>(`${BASE}/${current.id}/signups`) };
    },
    [current?.id],
    true,
  );
  const rows = result && result.id === current?.id && !failed ? result.rows : [];
  const [busy, setBusy] = useState(0);
  const toast = useToast();

  async function checkin(n: Notice, residentId: number) {
    setBusy(residentId);
    try {
      await api(`${BASE}/${n.id}/signups/${residentId}/checkin`, { method: 'POST', json: {} });
      refresh();
      reloadList();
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
              <th>已报名 / 名额</th>
              <th>候补</th>
              <th>已签到</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {list.map((n) => (
              <tr key={n.id}>
                <td>{n.title}</td>
                <td>{n.place || '—'}</td>
                <td>{n.start_at ? n.start_at.slice(5, 16).replace('T', ' ') : '—'}</td>
                <td>
                  {n.signup_count} / {n.capacity || '不限'}
                </td>
                <td>{n.waitlist_count}</td>
                <td>{n.checked_count}</td>
                <td>
                  <button type="button" className="btn" disabled={!n.published || !!busy} onClick={() => select(n.id)}>
                    {n.published ? '看名单' : '未发布'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {current && (
        <>
          <PageHead
            title={`${current.title} · 报名名单`}
            sub={`正式 ${rows.filter((s) => !s.waitlisted).length} 人 · 候补 ${rows.filter((s) => s.waitlisted).length} 人`}
          />
          {failed ? (
            <Empty>{failed}</Empty>
          ) : result?.id !== current.id ? (
            <Loading />
          ) : (
            rows.length === 0 && <Empty>还没有人报名</Empty>
          )}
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
                    <td>{s.waitlisted ? '候补中' : s.checked_in_at ? s.checked_in_at.slice(11, 16) : '未签到'}</td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        disabled={!!busy || s.waitlisted || Boolean(s.checked_in_at)}
                        onClick={() => checkin(current, s.resident_id)}
                      >
                        {s.waitlisted ? '候补中' : s.checked_in_at ? '已核销' : '核销'}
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
