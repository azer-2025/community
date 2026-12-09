import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import {
  type Activity,
  type Item,
  listActivities,
  listItems,
  type MyItems,
  myItems,
  requestItem,
  signupActivity,
} from '../v5api';
import '../v5.css';
import '../sq-ui.css';

type Row = { kind: 'item'; data: Item } | { kind: 'event'; data: Activity };

const CHIPS: [string, string][] = [
  ['all', '全部'],
  ['item', '闲置好物'],
  ['event', '社区活动'],
  ['mine', '我的发布'],
];

const when = (at: string | null) => {
  if (!at) return '时间待定';
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * 社区首页（D-266）：按 社区模块原型/sq.html 重做。
 * 布局：标题+搜索 → 三入口 → 通知 → AI 发布 → 胶囊筛选 → 横排卡片流 → 右下发布。
 * 旧的「帖子/找人帮忙/接单赚钱/技能培训/附近」五栏与瀑布流不再使用。
 */
export default function CommunityHome() {
  const nav = useNavigate();
  const [chip, setChip] = useState('all');
  const [kw, setKw] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(0);

  const loadItems = useCallback(() => listItems(), []);
  const loadEvents = useCallback(() => listActivities(), []);
  const loadMine = useCallback(() => myItems(), []);
  const [items, , itemError] = useLoad<Item[]>(loadItems);
  const [events, , eventError] = useLoad<Activity[]>(loadEvents);
  const [mine] = useLoad<MyItems>(loadMine);

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    if (chip === 'all' || chip === 'item') {
      for (const it of items || []) list.push({ kind: 'item', data: it });
    }
    if (chip === 'all' || chip === 'event') {
      for (const ev of events || []) list.push({ kind: 'event', data: ev });
    }
    if (chip === 'mine') {
      for (const it of mine?.mine || []) {
        list.push({
          kind: 'item',
          data: {
            ...it,
            category_name: '',
            description: '',
            status_name: it.status,
            photos: [],
          } as unknown as Item,
        });
      }
    }
    if (!kw) return list;
    return list.filter((r) => {
      const text = r.kind === 'item' ? `${r.data.title}${r.data.description}` : r.data.title;
      return text.includes(kw);
    });
  }, [chip, items, events, mine, kw]);

  async function want(id: number) {
    setBusy(id);
    setMsg('');
    try {
      await requestItem(id);
      setMsg('已经告诉卖家了，等对方同意');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(0);
    }
  }

  async function signup(id: number) {
    setBusy(id);
    setMsg('');
    try {
      await signupActivity(id);
      setMsg('报名成功');
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(0);
    }
  }

  return (
    <div className="sq-page">
      <div className="sq-head">
        <div className="sq-head-row">
          <button type="button" className="sq-back" aria-label="返回" onClick={() => nav(-1)}>
            ‹
          </button>
          <div>
            <div className="sq-title">社区</div>
            <div className="sq-sub">附近的人和事</div>
          </div>
          <button type="button" className="sq-avatar" aria-label="我的" onClick={() => nav('/s/community/mine')}>
            👤
          </button>
        </div>
        <div className="sq-search">
          <span>🔍</span>
          <input placeholder="搜闲置、找活动、找达人…" value={kw} onChange={(e) => setKw(e.target.value)} />
          <button type="button" className="sq-search-btn" onClick={() => setKw(kw.trim())}>
            AI 搜
          </button>
        </div>
      </div>

      <div className="sq-entry-grid">
        {[
          ['🛍️', '闲置出租', '好物转让 · 当面交易', '/s/community/items'],
          ['🎪', '社区活动', '邻里聚会 · 物业通知', '/s/community/events'],
          ['🛠️', '邻居达人', '技能互助 · 上门服务', '/s/community/talents'],
        ].map(([icon, name, sub, to]) => (
          <button key={to} type="button" className="sq-entry" onClick={() => nav(to)}>
            <span className="sq-entry-icon">{icon}</span>
            <div className="sq-entry-name">{name}</div>
            <div className="sq-entry-sub">{sub}</div>
          </button>
        ))}
      </div>

      <div className="sq-notice">
        🔔 社区消息
        <button type="button" className="sq-notice-more" onClick={() => nav('/s/community/messages')}>
          查看 ›
        </button>
      </div>

      <div className="sq-ai">
        <span style={{ fontSize: 20 }}>✨</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="sq-ai-title">AI 帮你一键发布</div>
          <div className="sq-ai-sub">说一句话，自动填好标题、价格</div>
        </div>
        <button type="button" className="sq-ai-btn" onClick={() => nav('/s/community/ai-draft')}>
          立即发布
        </button>
      </div>

      <div className="sq-chips">
        {CHIPS.map(([k, label]) => (
          <button key={k} type="button" className={chip === k ? 'sq-chip on' : 'sq-chip'} onClick={() => setChip(k)}>
            {label}
          </button>
        ))}
      </div>

      {msg && <div className="sq-empty">{msg}</div>}
      {itemError && <div className="sq-empty">没取到：{itemError}</div>}
      {eventError && chip !== 'item' && <div className="sq-empty">活动没取到：{eventError}</div>}
      {!items && !itemError && <div className="sq-empty">正在加载…</div>}
      {rows.length === 0 && items && <div className="sq-empty">这里还空着，点右下角发一条</div>}

      <div className="sq-list">
        {rows.map((r) =>
          r.kind === 'item' ? (
            <div className="sq-card" key={`i${r.data.id}`}>
              <div className="sq-thumb">
                {r.data.photos?.[0] ? <img src={r.data.photos[0]} alt={r.data.title} /> : '📦'}
                <span className="sq-thumb-tag">闲置</span>
              </div>
              <div className="sq-body">
                <div className="sq-card-title">{r.data.title}</div>
                <div className="sq-card-desc">{r.data.description || r.data.category_name}</div>
                <div className="sq-tags">
                  <span className="sq-tag">{r.data.category_name}</span>
                  <span className="sq-tag peach">当面自提</span>
                </div>
                <div className="sq-price">
                  {r.data.price_fen ? (
                    <>
                      <i>¥</i>
                      <em>{(r.data.price_fen / 100).toFixed(0)}</em>
                      <span>元</span>
                    </>
                  ) : (
                    <span style={{ color: 'var(--sq-mint-ink)', fontWeight: 700, fontSize: 15 }}>免费送</span>
                  )}
                </div>
                <div className="sq-meta">🏘️ 本小区 · 邻居发布</div>
              </div>
              <button
                type="button"
                className="sq-primary"
                style={{ alignSelf: 'flex-end' }}
                disabled={busy === r.data.id || r.data.status !== 'available'}
                onClick={() => want(r.data.id)}
              >
                {r.data.status === 'available' ? '我想要' : r.data.status_name}
              </button>
              <button
                type="button"
                className="sq-heart"
                aria-label="私信"
                onClick={() => nav(`/s/community/items/${r.data.id}/chat`)}
              >
                💬
              </button>
            </div>
          ) : (
            <div className="sq-card" key={`e${r.data.id}`}>
              <div className="sq-thumb">
                {r.data.photos?.[0] ? <img src={r.data.photos[0]} alt={r.data.title} /> : '🎪'}
                <span className="sq-thumb-tag">活动</span>
              </div>
              <div className="sq-body">
                <div className="sq-card-title">{r.data.title}</div>
                <div className="sq-card-desc">
                  📍 {r.data.place || '小区内'} · 🕒 {when(r.data.starts_at)}
                </div>
                <div className="sq-tags">
                  <span className="sq-tag peach">已报 {r.data.joined}</span>
                  <span className="sq-tag">{r.data.capacity ? `限 ${r.data.capacity} 人` : '不限人数'}</span>
                </div>
                <div className="sq-meta">🏘️ 社区活动 · 物业发布</div>
              </div>
              <button
                type="button"
                className="sq-primary"
                style={{ alignSelf: 'flex-end' }}
                disabled={busy === r.data.id || (r.data.full && !r.data.signed)}
                onClick={() => signup(r.data.id)}
              >
                {r.data.signed ? '已报名' : r.data.full ? '名额已满' : '立即报名'}
              </button>
            </div>
          ),
        )}
      </div>

      <button type="button" className="sq-fab" onClick={() => nav('/s/community/items/new')}>
        ＋ 发帖
      </button>
    </div>
  );
}
