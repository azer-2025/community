import { useCallback, useState } from 'react';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { acceptTalentOrder, declineTalentOrder, finishTalentOrder, type TalentOrder, talentOrders } from '../v5api';
import '../v5.css';

const LABEL: Record<string, string> = {
  requested: '等确认',
  accepted: '已确认',
  done: '已完成',
  declined: '已拒绝',
  cancelled: '已取消',
};

/** 我的约（D-255）：我约别人的 + 别人约我的，达人能确认/拒绝/完成 */
export default function TalentOrders() {
  const load = useCallback(() => talentOrders(), []);
  const [data, reload, error] = useLoad(load);
  const [msg, setMsg] = useState('');

  async function act(id: number, fn: () => Promise<unknown>, text: string) {
    setMsg('');
    try {
      await fn();
      setMsg(text);
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  const row = (o: TalentOrder, asTalent: boolean) => (
    <div className="v5-card" key={o.id}>
      <div className="v5-row">
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 16, fontWeight: 600 }}>
            {o.slot_start ? o.slot_start.slice(5, 16).replace('T', ' ') : '待定'}
          </div>
          <div className="v5-muted">
            到 {o.slot_end ? o.slot_end.slice(11, 16) : '—'} · {LABEL[o.status] || o.status}
          </div>
        </div>
        {asTalent && o.status === 'requested' && (
          <>
            <button type="button" className="v5-btn" onClick={() => act(o.id, () => acceptTalentOrder(o.id), '已确认')}>
              确认
            </button>
            <button
              type="button"
              className="v5-btn ghost"
              onClick={() => act(o.id, () => declineTalentOrder(o.id), '已拒绝')}
            >
              拒绝
            </button>
          </>
        )}
        {o.status === 'accepted' && (
          <button
            type="button"
            className="v5-btn ghost"
            onClick={() => act(o.id, () => finishTalentOrder(o.id), '已完成')}
          >
            完成
          </button>
        )}
      </div>
    </div>
  );

  return (
    <>
      <NavBar title="我的约" />
      <div className="v5-page">
        {error && <div className="v5-card v5-muted">没取到：{error}</div>}
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        {!data && !error && <div className="v5-card v5-muted">正在加载…</div>}
        <div className="v5-h">
          别人约我的 <small>点确认才算约上</small>
        </div>
        {data?.as_talent.length === 0 && <div className="v5-card v5-muted">还没有人约你</div>}
        {data?.as_talent.map((o) => row(o, true))}
        <div className="v5-h">
          我约的 <small>等达人确认</small>
        </div>
        {data?.as_buyer.length === 0 && <div className="v5-card v5-muted">还没约过</div>}
        {data?.as_buyer.map((o) => row(o, false))}
      </div>
    </>
  );
}
