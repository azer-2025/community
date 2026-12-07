import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { createEvent } from '../v5api';
import '../v5.css';

const cls = (...xs: (string | false | undefined)[]) => xs.filter(Boolean).join(' ');

/** 发一场社区活动（D-249）：主办方三类，名额 0 = 不限 */
export default function EventNew() {
  const nav = useNavigate();
  const [title, setTitle] = useState('');
  const [place, setPlace] = useState('');
  const [body, setBody] = useState('');
  const [day, setDay] = useState('');
  const [from, setFrom] = useState('09:00');
  const [to, setTo] = useState('11:00');
  const [capacity, setCapacity] = useState(20);
  const [organizer, setOrganizer] = useState('committee');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit() {
    setErr('');
    if (!title.trim()) return setErr('写个标题吧');
    if (!day) return setErr('选个日子');
    setBusy(true);
    try {
      await createEvent({
        title: title.trim(),
        body: body.trim(),
        place: place.trim(),
        starts_at: new Date(`${day}T${from}`).toISOString(),
        ends_at: new Date(`${day}T${to}`).toISOString(),
        capacity,
        organizer_type: organizer,
      });
      nav('/s/community/events', { replace: true });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const orgs: [string, string][] = [
    ['property', '物业发起'],
    ['committee', '居委会/社区办'],
    ['merchant', '周边商户'],
  ];

  return (
    <>
      <NavBar title="发活动" />
      <div className="v5-page">
        <div className="v5-card">
          <input
            className="v5-input"
            placeholder="活动名称，如「亲子手工：做兔子灯」"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <input
            className="v5-input"
            placeholder="地点，如「小区活动室（3 号楼一层）」"
            value={place}
            onChange={(e) => setPlace(e.target.value)}
          />
          <textarea
            className="v5-input"
            rows={3}
            placeholder="活动说明（可选）"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <div className="v5-row" style={{ gap: 8 }}>
            <input className="v5-input" type="date" value={day} onChange={(e) => setDay(e.target.value)} />
            <input className="v5-input" type="time" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input className="v5-input" type="time" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="v5-row" style={{ gap: 8 }}>
            <span className="v5-muted">名额</span>
            <input
              className="v5-input"
              type="number"
              min={0}
              value={capacity}
              onChange={(e) => setCapacity(Number(e.target.value))}
              style={{ width: 90 }}
            />
            <span className="v5-muted">0 = 不限</span>
          </div>
          <div className="v5-row" style={{ gap: 8, flexWrap: 'wrap' }}>
            {orgs.map(([k, label]) => (
              <button
                key={k}
                type="button"
                className={cls('v5-btn', organizer !== k && 'ghost')}
                onClick={() => setOrganizer(k)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        {err && <div className="v5-card v5-muted">{err}</div>}
        <button type="button" className="v5-btn" style={{ width: '100%', height: 46 }} disabled={busy} onClick={submit}>
          {busy ? '正在发布…' : '发布'}
        </button>
      </div>
    </>
  );
}
