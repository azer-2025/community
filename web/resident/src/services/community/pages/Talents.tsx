import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { bookTalent, listTalents, type Slot, slotsOf, type Talent } from '../v5api';
import '../v5.css';

/** 邻居达人：先看人（实名/服务次数/价），再看档期，约就锁住 */
export default function Talents() {
  const nav = useNavigate();
  const load = useCallback(() => listTalents(), []);
  const [data, , error] = useLoad<Talent[]>(load);
  const [open, setOpen] = useState(0);
  const [slots, setSlots] = useState<Slot[]>([]);
  const [msg, setMsg] = useState('');

  async function showSlots(t: Talent) {
    setMsg('');
    setOpen(open === t.id ? 0 : t.id);
    if (open === t.id) return;
    try {
      setSlots(await slotsOf(t.id));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  async function book(talentId: number, slotId: number) {
    setMsg('');
    try {
      await bookTalent(talentId, slotId);
      setMsg('已约，等达人确认');
      setSlots(await slotsOf(talentId));
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
      setSlots(await slotsOf(talentId));
    }
  }

  return (
    <>
      <NavBar title="邻居达人" />
      <div className="v5-page">
        <div className="v5-row" style={{ gap: 8, marginBottom: 10 }}>
          <button
            type="button"
            className="v5-btn ghost"
            style={{ flex: 1 }}
            onClick={() => nav('/s/community/talents/slots')}
          >
            我的档期
          </button>
          <button
            type="button"
            className="v5-btn ghost"
            style={{ flex: 1 }}
            onClick={() => nav('/s/community/talents/orders')}
          >
            我的约
          </button>
          <button
            type="button"
            className="v5-btn ghost"
            style={{ flex: 1 }}
            onClick={() => nav('/s/community/talents/apply')}
          >
            申请入驻
          </button>
        </div>
        <div className="v5-h">
          本小区能人 <small>实名邻居 · 做完互相评价</small>
        </div>
        {error && <div className="v5-card v5-muted">没取到：{error}</div>}
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        {!data && !error && <div className="v5-card v5-muted">正在加载…</div>}
        {data?.length === 0 && <div className="v5-card v5-muted">还没有达人入驻</div>}
        {data?.map((t: Talent) => (
          <div className="v5-card" key={t.id}>
            <div className="v5-row">
              <div
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  background: 'var(--brand-t)',
                  color: 'var(--brand)',
                  display: 'grid',
                  placeItems: 'center',
                  fontWeight: 700,
                }}
              >
                {t.skill_names[0]?.slice(0, 1) || '达'}
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="v5-row">
                  <div style={{ fontSize: 16, fontWeight: 700 }}>{t.skill_names.join(' / ') || '达人'}</div>
                  <span className="v5-pill green">已实名</span>
                  {t.accepts_home && <span className="v5-pill blue">可上门</span>}
                </div>
                <div className="v5-muted">
                  服务 {t.service_count} 次{t.rating ? ' · 评分 ' + t.rating : ''}
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--red)' }}>
                  {(t.price_fen / 100).toFixed(0)}
                </div>
                <div className="v5-muted">元/{t.price_unit}</div>
              </div>
            </div>
            <div className="v5-row" style={{ marginTop: 10 }}>
              <div className="v5-muted" style={{ flex: 1 }}>
                {t.service_area || '本小区'}
              </div>
              <button className="v5-btn ghost" onClick={() => showSlots(t)}>
                {open === t.id ? '收起档期' : '看档期'}
              </button>
            </div>
            {open === t.id && (
              <div style={{ marginTop: 10 }}>
                {slots.length === 0 && <div className="v5-muted">还没有排出档期</div>}
                {slots.map((s) => (
                  <div className="v5-row" key={s.id} style={{ padding: '6px 0' }}>
                    <div className="v5-muted" style={{ flex: 1 }}>
                      {s.start_at.slice(5, 16).replace('T', ' ')}–{s.end_at.slice(11, 16)} · {s.state_name}
                    </div>
                    <button
                      className={'v5-btn' + (s.state === 'free' ? '' : ' off')}
                      disabled={s.state !== 'free'}
                      onClick={() => book(t.id, s.id)}
                    >
                      {s.state === 'free' ? '约' : '已占'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
