import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { addSlots, myTalent, removeSlot, type Slot, type Talent, talentSlots } from '../v5api';
import '../v5.css';

/** 我的档期（D-261）：达人自己排可约时段；被约走的不给删 */
export default function TalentSlots() {
  const nav = useNavigate();
  const loadTalent = useCallback(() => myTalent(), []);
  const [talent, reloadTalent, talentError] = useLoad<Talent | null>(loadTalent, [], true);
  const loadSlots = useCallback(() => (talent ? talentSlots(talent.id) : Promise.resolve([])), [talent]);
  const [slots, reloadSlots, slotsError] = useLoad<Slot[]>(loadSlots, [talent?.id, talent?.status]);

  const [day, setDay] = useState('');
  const [from, setFrom] = useState('18:00');
  const [to, setTo] = useState('20:00');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  async function add() {
    if (!day) return setMsg('选个日子');
    setBusy(true);
    setMsg('');
    try {
      await addSlots([
        { start_at: new Date(`${day}T${from}`).toISOString(), end_at: new Date(`${day}T${to}`).toISOString() },
      ]);
      setMsg('已加上');
      reloadSlots();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  async function drop(id: number) {
    setMsg('');
    try {
      await removeSlot(id);
      reloadSlots();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  }

  if (talentError) {
    return (
      <>
        <NavBar title="我的档期" />
        <div className="v5-page">
          <div className="v5-card v5-muted">没取到：{talentError}</div>
        </div>
      </>
    );
  }

  if (talent === undefined) {
    return (
      <>
        <NavBar title="我的档期" />
        <div className="v5-page">
          <div className="v5-card v5-muted">正在加载…</div>
        </div>
      </>
    );
  }

  if (talent?.status === 'pending')
    return (
      <>
        <NavBar title="我的档期" />
        <div className="v5-page">物业审核中，通过后才能排班。</div>
      </>
    );
  if (talent === null || talent.status === 'off') {
    return (
      <>
        <NavBar title="我的档期" />
        <div className="v5-page">
          <div className="v5-card v5-muted">你还没申请成为达人，先去提交申请，物业通过后就能排档期。</div>
          <button
            type="button"
            className="v5-btn"
            style={{ width: '100%' }}
            onClick={() => nav('/s/community/talents/apply')}
          >
            去申请
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      <NavBar title="我的档期" />
      <div className="v5-page">
        <div className="v5-card">
          <div className="v5-row">
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 16, fontWeight: 700 }}>{talent.skill_names.join(' / ') || '我的服务'}</div>
              <div className="v5-muted">状态：{talent.status_name}</div>
            </div>
          </div>
        </div>

        <div className="v5-h">
          排新档期 <small>居民只能约你排出来的时段</small>
        </div>
        <div className="v5-card">
          <div className="v5-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <input className="v5-input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            <input className="v5-input" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
            <span className="v5-muted">到</span>
            <input className="v5-input" type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <button
            type="button"
            className="v5-btn"
            style={{ width: '100%', marginTop: 8 }}
            disabled={busy}
            onClick={add}
          >
            {busy ? '正在加…' : '加上这个时段'}
          </button>
          {msg && (
            <div className="v5-muted" style={{ marginTop: 6 }}>
              {msg}
            </div>
          )}
        </div>

        <div className="v5-h">
          已排的档期 <small>{slots?.length ?? 0} 个</small>
        </div>
        {slotsError && <div className="v5-card v5-muted">没取到：{slotsError}</div>}
        {slots?.length === 0 && <div className="v5-card v5-muted">还没排档期，上面加一个</div>}
        {slots?.map((s: Slot) => (
          <div className="v5-card" key={s.id}>
            <div className="v5-row">
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 600 }}>{s.start_at.slice(5, 16).replace('T', ' ')}</div>
                <div className="v5-muted">
                  到 {s.end_at.slice(11, 16)} · {s.state_name}
                </div>
              </div>
              {s.state === 'free' ? (
                <button type="button" className="v5-btn ghost" onClick={() => drop(s.id)}>
                  删掉
                </button>
              ) : (
                <span className="v5-pill">{s.state_name}</span>
              )}
            </div>
          </div>
        ))}
        <button
          type="button"
          className="v5-btn ghost"
          style={{ width: '100%', marginTop: 8 }}
          onClick={() => reloadTalent()}
        >
          刷新
        </button>
      </div>
    </>
  );
}
