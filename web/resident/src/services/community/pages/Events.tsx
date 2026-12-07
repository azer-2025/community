import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { type Activity, cancelActivity, listActivities, signupActivity } from '../v5api';
import '../v5.css';

/** 社区活动（D-250）：看物业在后台发的活动，报名真的占名额 */
export default function Events() {
  const nav = useNavigate();
  const load = useCallback(() => listActivities(), []);
  const [data, reload, error] = useLoad<Activity[]>(load);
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
        <button
          type="button"
          className="v5-btn"
          style={{ width: '100%', marginBottom: 10 }}
          onClick={() => nav('/s/community/events/new')}
        >
          发起一场活动
        </button>
        {error && <div className="v5-card v5-muted">没取到：{error}</div>}
        {msg && <div className="v5-card v5-muted">{msg}</div>}
        {!data && !error && <div className="v5-card v5-muted">正在加载…</div>}
        {data?.length === 0 && <div className="v5-card v5-muted">还没有活动，等社区发一场吧</div>}
        {data?.map((e: Activity) => {
          const d = e.starts_at ? new Date(e.starts_at) : null;
          const pct = e.capacity ? Math.min(100, Math.round((e.joined / e.capacity) * 100)) : 0;
          return (
            <div className="v5-card" key={e.id} style={{ overflow: 'hidden' }}>
              {e.photos?.[0] && (
                <img src={e.photos[0]} alt={e.title} style={{ width: '100%', height: 130, objectFit: 'cover' }} />
              )}
              <div className="v5-row" style={{ alignItems: 'stretch', padding: e.photos?.[0] ? 12 : 0 }}>
                <div className="v5-date">
                  <div style={{ fontSize: 20, fontWeight: 800, color: 'var(--brand)' }}>
                    {d ? String(d.getDate()).padStart(2, '0') : '—'}
                  </div>
                  <div style={{ fontSize: 11, color: 'var(--brand)' }}>
                    {d ? `周${'日一二三四五六'[d.getDay()]}` : '待定'}
                  </div>
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 16, fontWeight: 700 }}>{e.title}</div>
                  <div className="v5-muted" style={{ marginTop: 4 }}>
                    {e.starts_at ? e.starts_at.slice(11, 16) : ''} {e.place ? `· ${e.place}` : ''}
                  </div>
                  <div className="v5-bar">
                    <i style={{ width: `${pct}%` }} />
                  </div>
                  <div className="v5-row" style={{ marginTop: 8 }}>
                    <div className="v5-muted" style={{ flex: 1 }}>
                      已报 {e.joined} / {e.capacity || '不限'}
                    </div>
                    {e.signed ? (
                      <button
                        className="v5-btn ghost"
                        disabled={busy === e.id}
                        onClick={() => act(e.id, () => cancelActivity(e.id), '已取消报名')}
                      >
                        取消报名
                      </button>
                    ) : (
                      <button
                        className="v5-btn"
                        disabled={busy === e.id || e.full}
                        onClick={() => act(e.id, () => signupActivity(e.id), '报名成功')}
                      >
                        {e.full ? '名额已满' : '报名'}
                      </button>
                    )}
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
