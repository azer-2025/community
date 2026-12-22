import { useCallback, useState } from 'react';
import { api } from '../../api/client';
import { Empty, Loading, PageHead, useLoad, useToast } from '../../components';

interface Talent {
  id: number;
  resident_id: number;
  applicant: string;
  skills: string[];
  skill_names: string[];
  intro: string;
  price_fen: number;
  price_unit: string;
  service_area: string;
  accepts_home: boolean;
  status: string;
  status_name: string;
  service_count: number;
}

const BASE = '/api/community/talents';

/** 达人审核（D-255）：物业管家看申请、通过或驳回 */
export default function Talents() {
  const load = useCallback(() => api<Talent[]>(`${BASE}/pending`), []);
  const [data, reload, error] = useLoad<Talent[]>(load, [], true);
  const [busy, setBusy] = useState(0);
  const toast = useToast();

  async function review(id: number, ok: boolean) {
    setBusy(id);
    try {
      await api(`${BASE}/${id}/review`, { method: 'POST', json: { ok } });
      toast(ok ? '已通过' : '已驳回');
      reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'err');
    } finally {
      setBusy(0);
    }
  }

  return (
    <>
      <PageHead title="达人审核" sub="居民申请成为社区达人，通过后才会出现在居民端" />
      {error && <Empty>没读出来：{error}</Empty>}
      {!data && !error && <Loading />}
      {data?.length === 0 && <Empty>没有待审核的达人；居民在社区页提交申请后会出现在这里</Empty>}
      {data && data.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>申请人</th>
              <th>技能</th>
              <th>介绍</th>
              <th>价格</th>
              <th>范围</th>
              <th>上门</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {data.map((t) => (
              <tr key={t.id}>
                <td>{t.applicant || `居民 #${t.resident_id}`}</td>
                <td>{t.skill_names.join(' / ')}</td>
                <td>{t.intro || '—'}</td>
                <td>
                  ¥{(t.price_fen / 100).toFixed(0)}/{t.price_unit}
                </td>
                <td>{t.service_area || '本小区'}</td>
                <td>{t.accepts_home ? '可以' : '到店'}</td>
                <td>
                  <button type="button" className="btn" disabled={busy === t.id} onClick={() => review(t.id, true)}>
                    通过
                  </button>{' '}
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busy === t.id}
                    onClick={() => review(t.id, false)}
                  >
                    驳回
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
