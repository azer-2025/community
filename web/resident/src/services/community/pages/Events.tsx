import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { cancelSignup, type Event, listEvents, signupEvent } from '../v5api';
import '../v5.css';

/** 社区活动：真报名（占名额）、满员进候补、可取消 */
export default function Events() {
  const nav = useNavigate();
  const load = useCallback(() => listEvents(), []);
  const [data, reload, error] = useLoad<Event[]>(load);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(0);

  async function act(id: number, fn: () => Promise<unknown>, text: string) {
    setBusy(id);
    setMsg('');
    try {
      await fn();
      setMsg(text);
      reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(0);
    }
  }

  return (
    <>
      <NavBar title="社区活动" />
      <div className="v5-page">
        <div className="v5-h">
          本周社区 <small>物业 · 居委会 · 周边商户</small>
        </div>
        {error && <div className="v5-card v5-muted">没取到：{error}</div>}
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        {!data && !error && <div className="v5-card v5-muted">正在加载…</div>}
        {data?.length === 0 && <div className="v5-card v5-muted">还没有活动，等社区发一场吧</div>}
        {data?.map((e: Event) => {
          const full = e.capacity > 0 && e.joined >= e.capacity;
          const pct = e.capacity ? Math.min(100, Math.round((e.joined / e.capacity) * 100)) : 0;
          const d = new Date(e.starts_at);
          return (
            <div className="v5-card" key={e.id}>
              <div className="v5-row" style={{ alignItems: 'stretch' }}>
                <div className="v5-date">
                  <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--brand)' }}>
                    {String(d.getDate()).padStart(2, '0')}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--brand)' }}>周{'日一二三四五六'[d.getDay()]}</div>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="v5-row">
                    <div style={{ fontSize: 16, fontWeight: 700 }}>{e.title}</div>
                    <span className="v5-pill orange">{e.organizer_name}</span>
                  </div>
                  <div className="v5-muted" style={{ marginTop: 4 }}>
                    {e.starts_at.slice(11, 16)} 开始 · {e.place}
                  </div>
                  <div className="v5-bar">
                    <i style={{ width: pct + '%' }} />
                  </div>
                  <div className="v5-row" style={{ marginTop: 8 }}>
                    <div className="v5-muted" style={{ flex: 1 }}>
                      已报 {e.joined} / {e.capacity || '不限'}
                    </div>
                    <button
                      className={'v5-btn' + (full ? ' off' : '')}
                      disabled={busy === e.id}
                      onClick={() => act(e.id, () => signupEvent(e.id), full ? '已进候补' : '报名成功')}
                    >
                      {full ? '候补' : '报名'}
                    </button>
                    <button
                      className="v5-btn ghost"
                      disabled={busy === e.id}
                      onClick={() => act(e.id, () => cancelSignup(e.id), '已取消')}
                    >
                      取消
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
