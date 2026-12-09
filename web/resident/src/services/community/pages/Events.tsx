import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { NavBar } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import { type Activity, cancelActivity, listActivities, signupActivity } from '../v5api';
import '../v5.css';
import '../sq-ui.css';

const KINDS: [string, string][] = [
  ['', '全部'],
  ['week', '本周'],
  ['mine', '我报名的'],
];

const when = (at: string | null) => {
  if (!at) return '时间待定';
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/** 社区活动（按 sq.html 重排）：海报 + 横排信息 + 橙色报名按钮 */
export default function Events() {
  const nav = useNavigate();
  const load = useCallback(() => listActivities(), []);
  const [data, reload, error] = useLoad<Activity[]>(load);
  const [kind, setKind] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(0);

  const shown = useMemo(() => {
    const list = data || [];
    if (kind === 'mine') return list.filter((a) => a.signed);
    if (kind === 'week') {
      const end = Date.now() + 7 * 86400000;
      return list.filter((a) => {
        const at = a.starts_at ? new Date(a.starts_at).getTime() : 0;
        return at >= Date.now() - 3600000 && at <= end;
      });
    }
    return list;
  }, [data, kind]);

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
      <div className="sq-page">
        <div className="sq-head">
          <div className="sq-title">社区活动</div>
          <div className="sq-sub">邻里聚会 · 物业通知 · 一起参加</div>
          <div className="sq-search">
            <span>🎪</span>
            <input placeholder="搜活动、看本周安排…" readOnly value="" />
            <button type="button" className="sq-search-btn" onClick={() => nav('/s/community/ai-draft?kind=activity')}>
              AI 发起
            </button>
          </div>
        </div>

        <div className="sq-chips">
          {KINDS.map(([k, label]) => (
            <button key={k} type="button" className={kind === k ? 'sq-chip on' : 'sq-chip'} onClick={() => setKind(k)}>
              {label}
            </button>
          ))}
        </div>

        {msg && <div className="sq-empty">{msg}</div>}
        {error && <div className="sq-empty">没取到：{error}</div>}
        {!data && !error && <div className="sq-empty">正在加载…</div>}
        {data && shown.length === 0 && <div className="sq-empty">还没有活动，等社区发一场</div>}

        <div className="sq-list">
          {shown.map((a: Activity) => {
            const pct = a.capacity ? Math.min(100, Math.round((a.joined / a.capacity) * 100)) : 0;
            return (
              <div className="sq-card" key={a.id}>
                <div className="sq-thumb">
                  {a.photos?.[0] ? <img src={a.photos[0]} alt={a.title} /> : '🎪'}
                  <span className="sq-thumb-tag">活动</span>
                </div>
                <div className="sq-body">
                  <div className="sq-card-title">{a.title}</div>
                  <div className="sq-card-desc">
                    📍 {a.place || '小区内'} · 🕒 {when(a.starts_at)}
                  </div>
                  <div className="sq-tags">
                    <span className="sq-tag peach">已报 {a.joined}</span>
                    <span className="sq-tag">{a.capacity ? `限 ${a.capacity} 人` : '不限人数'}</span>
                  </div>
                  <div style={{ height: 5, background: 'var(--sq-line)', borderRadius: 3, marginTop: 4 }}>
                    <div
                      style={{ width: `${pct}%`, height: '100%', borderRadius: 3, background: 'var(--sq-action)' }}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  className="sq-primary"
                  style={{ alignSelf: 'flex-end' }}
                  disabled={busy === a.id || (a.full && !a.signed)}
                  onClick={() =>
                    a.signed
                      ? act(a.id, () => cancelActivity(a.id), '已取消报名')
                      : act(a.id, () => signupActivity(a.id), '报名成功')
                  }
                >
                  {a.signed ? '取消报名' : a.full ? '名额已满' : '立即报名'}
                </button>
              </div>
            );
          })}
        </div>

        <button type="button" className="sq-fab" onClick={() => nav('/s/community/events/new')}>
          ＋ 发起
        </button>
      </div>
    </>
  );
}
