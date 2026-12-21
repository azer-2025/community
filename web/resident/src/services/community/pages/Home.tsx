// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片/筛选条承载点击，与 sq.html 原型的交互一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { CalendarDays, CircleUserRound, Megaphone, Package, Search, Wrench } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLoad } from '../../../components/useLoad';
import {
  type Activity,
  applyTalent,
  bookTalent,
  createItem,
  type Item,
  listActivities,
  listItems,
  listTalents,
  type MyItems,
  myItems,
  myTalent,
  requestItem,
  signupActivity,
  slotsOf,
  type Talent,
  type TalentOrder,
  talentOrders,
} from '../v5api';
import '../v5.css';
import '../sq-home.css';

type Tab = 'idle' | 'event' | 'talent';

const PAGE = 10;

const IDLE_FILTERS = [
  ['all', '全部'],
  ['goods', '闲置好物'],
  ['house', '房屋出租'],
  ['mine', '我的发布'],
] as const;

const EVENT_FILTERS = [
  ['all', '全部'],
  ['社区', '社区活动'],
  ['物业', '物业通知'],
] as const;

const when = (at: string | null) => {
  if (!at) return '时间待定';
  const d = new Date(at);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}月${p(d.getDate())}日 ${p(d.getHours())}:${p(d.getMinutes())}`;
};

/**
 * 社区首页（D-267）：严格照 社区模块原型/sq.html 的布局、配色与交互。
 * 三个入口卡片切换页面（闲置出租 / 社区活动 / 邻居达人），底部 tabbar 用 App 原生的。
 */
export default function CommunityHome() {
  const nav = useNavigate();
  const [tab, setTab] = useState<Tab>('event');
  const [idleFilter, setIdleFilter] = useState('all');
  const [eventFilter, setEventFilter] = useState('all');
  const [kw, setKw] = useState('');
  const [sort, setSort] = useState('latest');
  const [searchItems, setSearchItems] = useState<Item[] | null>(null);
  const [searchTalents, setSearchTalents] = useState<Talent[] | null>(null);
  const [sortedItems, setSortedItems] = useState<Item[] | null>(null);
  const [msg, setMsg] = useState('');
  const [toastOk, setToastOk] = useState(true);
  const [slide, setSlide] = useState(0);
  const [busy, setBusy] = useState(0);
  const [sheetTalent, setSheetTalent] = useState<Talent | null>(null);
  const [sheetSlots, setSheetSlots] = useState<
    { id: number; start_at: string; end_at: string; state: string; state_name: string }[]
  >([]);
  const [expect, setExpect] = useState('本周六上午');
  const [addr, setAddr] = useState('');
  const [pickSlot, setPickSlot] = useState(0);
  const [publish, setPublish] = useState(false);
  const [pTitle, setPTitle] = useState('');
  const [pDesc, setPDesc] = useState('');
  const [pPrice, setPPrice] = useState('');
  const [chooseKind, setChooseKind] = useState(false);
  const [become, setBecome] = useState(false);
  const [bSkill, setBSkill] = useState('tutor');
  const [bIntro, setBIntro] = useState('');
  const [bName, setBName] = useState('');
  const [bArea, setBArea] = useState('');
  const [bPrice, setBPrice] = useState('');
  const canApply = Boolean(bName.trim() && bIntro.trim() && Number(bPrice) > 0);

  const [firstItems, , itemErr] = useLoad<Item[]>(useCallback(() => listItems({ limit: PAGE }), []));
  const [extraItems, setExtraItems] = useState<Item[]>([]);
  const [itemEnd, setItemEnd] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [eventShown, setEventShown] = useState(PAGE);
  const [events, reloadEvents, eventErr] = useLoad<Activity[]>(useCallback(() => listActivities(), []));
  const items = useMemo(() => [...(firstItems || []), ...extraItems], [firstItems, extraItems]);
  const [mine] = useLoad<MyItems>(useCallback(() => myItems(), []));
  const [firstTalents, , talentErr] = useLoad<Talent[]>(useCallback(() => listTalents({ limit: PAGE }), []));
  const [extraTalents, setExtraTalents] = useState<Talent[]>([]);
  const [talentEnd, setTalentEnd] = useState(false);
  const talents = useMemo(() => [...(firstTalents || []), ...extraTalents], [firstTalents, extraTalents]);
  const [me, reloadMe] = useLoad<Talent | null>(useCallback(() => myTalent(), []));
  const [orders, reloadOrders] = useLoad(useCallback(() => talentOrders(), []));
  const myBookings = useMemo(() => {
    const map = new Map<number, TalentOrder>();
    for (const o of orders?.as_buyer || []) {
      if (o.status === 'requested' || o.status === 'accepted') map.set(o.talent_id, o);
    }
    return map;
  }, [orders]);

  const idleList = useMemo<Item[]>(() => {
    if (sortedItems && idleFilter !== 'mine') {
      if (idleFilter === 'house') return sortedItems.filter((i) => (i.kind || 'goods') === 'house');
      if (idleFilter === 'goods') return sortedItems.filter((i) => (i.kind || 'goods') === 'goods');
      return sortedItems;
    }
    if (idleFilter === 'mine') {
      return (mine?.mine || []).map(
        (m) =>
          ({
            id: m.id,
            title: m.title,
            description: '',
            category_name: '闲置',
            category: 'other',
            status: m.status,
            status_name: m.status,
            price_fen: m.price_fen,
            photos: [],
          }) as unknown as Item,
      );
    }
    const all = items || [];
    if (idleFilter === 'house') return all.filter((i) => (i.kind || 'goods') === 'house');
    if (idleFilter === 'goods') return all.filter((i) => (i.kind || 'goods') === 'goods');
    return all;
  }, [items, mine, idleFilter, sortedItems]);

  const eventList = useMemo(() => {
    const all = events || [];
    if (eventFilter === '社区') return all.filter((e) => (e.kind || 'activity') === 'activity');
    if (eventFilter === '物业') return all.filter((e) => (e.kind || 'activity') === 'notice');
    return all;
  }, [events, eventFilter]);

  const searched = useMemo(() => {
    const k = kw.trim();
    if (!k) return null;
    return {
      items: searchItems ?? (items || []).filter((i) => `${i.title}${i.description}`.includes(k)),
      events: (events || []).filter((e) => e.title.includes(k)),
      talents: searchTalents ?? (talents || []).filter((t) => `${t.skill_names.join('')}${t.intro}`.includes(k)),
    };
  }, [kw, items, events, talents, searchItems, searchTalents]);

  useEffect(() => {
    const k = kw.trim();
    if (!k) {
      setSearchItems(null);
      setSearchTalents(null);
      return;
    }
    let alive = true;
    const t = setTimeout(() => {
      Promise.all([listItems({ q: k, limit: 20 }), listTalents({ q: k, limit: 20 })])
        .then(([a, b]) => {
          if (!alive) return;
          setSearchItems(a);
          setSearchTalents(b);
        })
        .catch(() => {
          if (alive) {
            setSearchItems([]);
            setSearchTalents([]);
          }
        });
    }, 250);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [kw]);

  useEffect(() => {
    if (sort === 'latest') {
      setSortedItems(null);
      return;
    }
    let alive = true;
    listItems({ sort, limit: 30 })
      .then((rows) => alive && setSortedItems(rows))
      .catch(() => alive && setSortedItems([]));
    return () => {
      alive = false;
    };
  }, [sort]);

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
      reloadEvents();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(0);
    }
  }

  async function openBooking(t: Talent) {
    setSheetTalent(t);
    setPickSlot(0);
    try {
      const rows = await slotsOf(t.id);
      setSheetSlots(rows);
      const free = rows.find((s) => s.state === 'free');
      if (free) setPickSlot(free.id);
    } catch {
      setSheetSlots([]);
    }
  }

  async function loadMoreItems() {
    const last = items[items.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await listItems({ limit: PAGE, cursor: last.id });
      setExtraItems((prev) => [...prev, ...next]);
      if (next.length < PAGE) setItemEnd(true);
    } finally {
      setLoadingMore(false);
    }
  }

  async function loadMoreTalents() {
    const last = talents[talents.length - 1];
    if (!last) return;
    const next = await listTalents({ limit: PAGE, cursor: last.id });
    setExtraTalents((prev) => [...prev, ...next]);
    if (next.length < PAGE) setTalentEnd(true);
  }

  async function book(talentId: number, slotId: number) {
    setMsg('');
    try {
      const note = [`地址：${addr || '本小区（面谈）'}`, `期望：${expect}`, '需求：按所选服务上门'].join('；');
      await bookTalent(talentId, slotId, note);
      setToastOk(true);
      setMsg('预约成功！达人确认后会通知你');
      setSheetTalent(null);
      reloadOrders();
      setAddr('');
      setExpect('');
    } catch (e) {
      setToastOk(false);
      setMsg(`预约失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  useEffect(() => {
    if (tab !== 'event') return;
    const timer = window.setInterval(() => setSlide((i) => (i + 1) % 3), 4000);
    return () => window.clearInterval(timer);
  }, [tab]);

  const noticeCount = events?.length || 0;

  return (
    <div className="sqx">
      <div className="top-header">
        <div className="header-title-row">
          <div className="header-brand">
            <h2>社区</h2>
            <span>邻里生活</span>
          </div>
          <div className="header-actions">
            <button
              type="button"
              aria-label="我的社区"
              className="circle-icon-btn"
              onClick={() => nav('/s/community/mine')}
            >
              <CircleUserRound size={22} />
            </button>
          </div>
        </div>
        <div className="search-bar">
          <Search size={18} aria-hidden="true" />
          <input
            placeholder="搜索活动、闲置或达人"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') setKw(e.currentTarget.value.trim());
            }}
          />
          <span className="ai-chip" onClick={() => setKw(kw.trim())}>
            搜索
          </span>
        </div>
      </div>

      <div className="module-cards">
        {(
          [
            ['event', CalendarDays, '社区活动', '活动与通知'],
            ['idle', Package, '闲置出租', '好物与房源'],
            ['talent', Wrench, '邻居达人', '技能与服务'],
          ] as const
        ).map(([k, Icon, title, sub]) => (
          <div key={k} data-tab={k} className={tab === k ? 'mod-card active' : 'mod-card'} onClick={() => setTab(k)}>
            <div className="m-top">
              <span className="m-ico">
                <Icon size={19} />
              </span>
              <span className="m-title">{title}</span>
            </div>
            <span className="m-sub">{sub}</span>
          </div>
        ))}
      </div>

      <div className="notice-strip" onClick={() => setTab('event')}>
        <div className="notice-left">
          <span className="notice-tag">
            <Megaphone size={15} /> 动态
          </span>
          <span className="notice-txt">
            {events?.[0] ? `${when(events[0].starts_at)} ${events[0].title}` : '暂时没有新通知'}
          </span>
        </div>
        <span className="notice-right">
          <i className="notice-dot" />共 {noticeCount} 条 ›
        </span>
      </div>

      {msg && <div className={toastOk ? 'toast' : 'toast fail'}>{msg}</div>}

      {searched ? (
        <div className="page active">
          <div className="filters">
            <div className="chip on">搜索结果</div>
          </div>
          {searched.items.length + searched.events.length + searched.talents.length === 0 && (
            <div className="empty">没有匹配的内容，试试更短的关键词</div>
          )}
          {searched.items.map((i) => (
            <div className="card" key={`si${i.id}`} onClick={() => nav(`/s/community/items/${i.id}`)}>
              <div className="thumb">
                <span className="badge-corner">闲置</span>
                {i.photos?.[0] ? (
                  <img src={i.photos[0]} alt="" />
                ) : (
                  <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>📦</span>
                )}
              </div>
              <div className="body">
                <div className="title">{i.title}</div>
                <div className="desc">{i.description || i.category_name}</div>
                <div className="tags">
                  <span className="tag t-mint">{i.category_name}</span>
                </div>
                <div className="bottom">
                  <div>
                    <div className="price">
                      ¥{(i.price_fen / 100).toFixed(0)}
                      <small>元</small>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ))}
          {searched.events.map((e) => (
            <div className="card" key={`se${e.id}`} onClick={() => nav(`/s/community/events/${e.id}`)}>
              <div className="thumb">
                <span className="badge-corner">{e.kind === 'notice' ? '通知' : '活动'}</span>
                {e.photos?.[0] ? (
                  <img src={e.photos[0]} alt="" />
                ) : (
                  <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>🎪</span>
                )}
              </div>
              <div className="body">
                <div className="title">{e.title}</div>
                <div className="desc">
                  📍 {e.place || '小区内'} · {when(e.starts_at)}
                </div>
              </div>
            </div>
          ))}
          {searched.talents.map((t) => (
            <div className="card" key={`st${t.id}`}>
              <div className="thumb">
                <span className="badge-corner">达人</span>
                <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>🛠️</span>
              </div>
              <div className="body">
                <div className="title">{t.skill_names.join(' / ')}</div>
                <div className="desc">{t.intro}</div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <>
          {tab === 'idle' && (
            <div className="page active">
              <div className="hero">
                <div>
                  <h3>✦ AI 帮你一键发布闲置</h3>
                  <p>说一句话，自动填好标题、价格</p>
                </div>
                <button type="button" className="hero-btn" onClick={() => setChooseKind(true)}>
                  立即发布
                </button>
              </div>
              <div className="filters">
                {IDLE_FILTERS.map(([k, label]) => (
                  <div key={k} className={idleFilter === k ? 'chip on' : 'chip'} onClick={() => setIdleFilter(k)}>
                    {label}
                  </div>
                ))}
              </div>
              <div className="reco" onClick={() => nav('/s/community/item-orders')} style={{ cursor: 'pointer' }}>
                🧾 我的交易 · 我卖出的 / 我买到的 ›
              </div>
              {itemErr && <div className="empty">加载失败：{itemErr}</div>}
              {!items && !itemErr && <div className="empty">正在加载…</div>}
              <div className="sort-row" style={{ display: 'flex', gap: 8, margin: '0 0 10px' }}>
                {[
                  ['latest', '最新'],
                  ['cheap', '最便宜'],
                  ['expensive', '最贵'],
                ].map(([k, label]) => (
                  <button key={k} type="button" className={sort === k ? 'chip on' : 'chip'} onClick={() => setSort(k)}>
                    {label}
                  </button>
                ))}
              </div>
              {idleList.length === 0 && items && <div className="empty">这里还空着，点右下角发一件</div>}
              {idleList.map((i) => (
                <div className="card card-goods" key={i.id} onClick={() => nav(`/s/community/items/${i.id}`)}>
                  <div className="thumb">
                    <span className="badge-corner">闲置</span>
                    {i.photos?.[0] ? (
                      <img src={i.photos[0]} alt="" />
                    ) : (
                      <span style={{ fontSize: 34, display: 'grid', placeItems: 'center', height: '100%' }}>📦</span>
                    )}
                  </div>
                  <div className="body">
                    <div className="title">{i.title}</div>
                    <div className="desc">{i.description || i.category_name}</div>
                    <div className="tags">
                      <span className="tag t-mint">{i.category_name}</span>
                      <span className="tag">当面自提</span>
                    </div>
                    <div className="bottom">
                      <div>
                        <div className="price">
                          {i.price_fen ? (
                            <>
                              ¥{(i.price_fen / 100).toFixed(0)}
                              <small>元</small>
                            </>
                          ) : (
                            <span style={{ color: 'var(--primary)' }}>免费送</span>
                          )}
                        </div>
                        <div className="poster">
                          <span className="avatar">邻</span>本小区 · 邻居发布
                        </div>
                      </div>
                      <button
                        type="button"
                        className="heart"
                        disabled={busy === i.id || i.status !== 'available'}
                        onClick={(e) => {
                          e.stopPropagation();
                          void want(i.id);
                        }}
                      >
                        {i.status === 'available' ? '♡' : '✓'}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {!itemEnd && idleList.length >= PAGE && (
                <button type="button" className="load-more" disabled={loadingMore} onClick={() => void loadMoreItems()}>
                  {loadingMore ? '加载中…' : '加载更多'}
                </button>
              )}
            </div>
          )}

          {tab === 'event' && (
            <div className="page active">
              <div className="banner">
                {(events && events.length > 0
                  ? events.slice(0, 3).map((e, i) => ({
                      tag: e.kind === 'notice' ? '物业通知' : '社区活动',
                      title: e.title,
                      sub: `${when(e.starts_at)} · ${e.place || '小区内'}`,
                      emoji: ['📢', '🎪', '🤝'][i],
                    }))
                  : [
                      { tag: '社区活动', title: '发现身边的活动', sub: '在这里查看活动时间和地点', emoji: '🎪' },
                      { tag: '物业通知', title: '关注小区新动态', sub: '选择物业分类查看通知', emoji: '📢' },
                      { tag: '邻里互助', title: '找邻居帮个忙', sub: '在邻居达人中查找服务', emoji: '🤝' },
                    ]
                ).map((s, i) => (
                  <div
                    key={i}
                    className={`slide slide-${i + 1}${slide === i ? ' on' : ''}`}
                    onClick={() => setSlide(i)}
                  >
                    <div className="slide-txt">
                      <small>{s.tag}</small>
                      <h3>{s.title}</h3>
                      <p>{s.sub}</p>
                    </div>
                    <span style={{ fontSize: 40 }}>{s.emoji}</span>
                  </div>
                ))}
                <div className="dots">
                  {[0, 1, 2].map((i) => (
                    <i
                      key={i}
                      className={slide === i ? 'on' : ''}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        setSlide(i);
                      }}
                    />
                  ))}
                </div>
              </div>
              <div className="filters">
                {EVENT_FILTERS.map(([k, label]) => (
                  <div key={k} className={eventFilter === k ? 'chip on' : 'chip'} onClick={() => setEventFilter(k)}>
                    {label}
                  </div>
                ))}
              </div>
              {eventErr && <div className="empty">加载失败：{eventErr}</div>}
              {!events && !eventErr && <div className="empty">正在加载…</div>}
              {eventList.length === 0 && events && <div className="empty">当前分类暂无动态</div>}
              {eventList.slice(0, eventShown).map((e) => (
                <div className="card" key={e.id} onClick={() => nav(`/s/community/events/${e.id}`)}>
                  <div className="thumb">
                    <span className="badge-corner">{e.kind === 'notice' ? '通知' : '活动'}</span>
                    {e.photos?.[0] ? (
                      <img src={e.photos[0]} alt="" />
                    ) : (
                      <span style={{ fontSize: 34, display: 'grid', placeItems: 'center', height: '100%' }}>🎪</span>
                    )}
                  </div>
                  <div className="body">
                    <div className="title">{e.title}</div>
                    <div className="desc">
                      📍 {e.place || '小区内'} · {when(e.starts_at)}
                    </div>
                    <div className="tags">
                      <span className="tag t-mint">已报 {e.joined}</span>
                      <span className="tag">{e.capacity ? `限 ${e.capacity} 人` : '不限人数'}</span>
                    </div>
                    <div className="bottom">
                      <div>
                        <div className="poster">
                          <span className="avatar">物</span>
                          {e.kind === 'notice' ? '物业通知' : '社区活动'}
                        </div>
                      </div>
                      <button
                        type="button"
                        className={e.signed ? 'heart pill booked' : 'heart pill'}
                        disabled={busy === e.id || (e.full && !e.signed)}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          if (e.signed) nav(`/s/community/events/${e.id}`);
                          else void signup(e.id);
                        }}
                      >
                        {e.waitlisted ? '候补中' : e.signed ? '已报名' : e.full ? '名额已满' : '立即报名'}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
              {eventList.length > eventShown && (
                <button type="button" className="load-more" onClick={() => setEventShown((n) => n + PAGE)}>
                  加载更多
                </button>
              )}
            </div>
          )}

          {tab === 'talent' && (
            <div className="page active">
              {/* 达人入驻 / 我的接单（D-275/D-276，照 sq 的入口条） */}
              <div
                className={me ? 'become-entry active' : 'become-entry'}
                onClick={() => (me ? nav('/s/community/talents/orders') : setBecome(true))}
              >
                <span className="b-ico">🙋</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="b-title">{`${me ? '我的接单' : '我是达人 · 申请入驻'}`}</div>
                  <div className="b-sub">
                    {me ? `状态：${me.status_name} · 看别人约你的需求` : '展示生活技能，接单赚取邻里外快'}
                  </div>
                </div>
                <span className="b-arrow">›</span>
              </div>
              {talentErr && <div className="empty">加载失败：{talentErr}</div>}
              {!talents && !talentErr && <div className="empty">正在加载…</div>}
              {talents?.length === 0 && <div className="empty">还没有达人入驻</div>}
              {talents?.map((t) => (
                <div className="card" key={t.id}>
                  <div className="thumb">
                    <span className="badge-corner">邻居</span>
                    <span style={{ fontSize: 34, display: 'grid', placeItems: 'center', height: '100%' }}>🛠️</span>
                  </div>
                  <div className="body">
                    <div className="title">{t.skill_names.join(' / ')}</div>
                    <div className="desc">{t.intro || t.service_area}</div>
                    <div className="tags">
                      <span className={myBookings.has(t.id) ? 'tag booked-tag' : 'tag'}>
                        {myBookings.has(t.id) ? '已预约' : '未预约'}
                      </span>
                      <span className="tag t-mint">⭐ {t.rating ?? '新'}</span>
                      <span className="tag">服务 {t.service_count} 次</span>
                      {t.accepts_home && <span className="tag">可上门</span>}
                    </div>
                    <div className="bottom">
                      <div>
                        <div className="price">
                          ¥{(t.price_fen / 100).toFixed(0)}
                          <small>/{t.price_unit}</small>
                        </div>
                        <div className="poster">
                          <span className="avatar">达</span>
                          {t.service_area || '本小区'}
                        </div>
                      </div>
                      {myBookings.has(t.id) ? (
                        <button
                          type="button"
                          className="heart pill booked"
                          onClick={(e) => {
                            e.stopPropagation();
                            nav(`/s/community/talents/bookings/${myBookings.get(t.id)?.id}`);
                          }}
                        >
                          已预约
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="heart pill"
                          onClick={(e) => {
                            e.stopPropagation();
                            void openBooking(t);
                          }}
                        >
                          预约
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {!talentEnd && (talents?.length || 0) >= PAGE && (
                <button type="button" className="load-more" onClick={() => void loadMoreTalents()}>
                  加载更多
                </button>
              )}
            </div>
          )}
        </>
      )}

      {chooseKind && (
        <div className="sheet-mask" onClick={() => setChooseKind(false)}>
          <div className="sheet-card" onClick={(ev) => ev.stopPropagation()} style={{ position: 'relative' }}>
            <button type="button" className="sheet-close" onClick={() => setChooseKind(false)}>
              ✕
            </button>
            <h3 className="sheet-title">发布什么？</h3>
            <div className="sheet-body">
              <div
                className="card"
                style={{ margin: '0 0 10px', cursor: 'pointer' }}
                onClick={() => {
                  setChooseKind(false);
                  nav('/s/community/items/new?kind=goods');
                }}
              >
                <div className="thumb">
                  <span className="badge-corner">物品</span>
                  <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>📦</span>
                </div>
                <div className="body">
                  <div className="title">挂物品</div>
                  <div className="desc">闲置好物、二手电器、书本玩具</div>
                </div>
              </div>
              <div
                className="card"
                style={{ margin: '0 0 10px', cursor: 'pointer' }}
                onClick={() => {
                  setChooseKind(false);
                  nav('/s/community/items/new?kind=house');
                }}
              >
                <div className="thumb">
                  <span className="badge-corner">房屋</span>
                  <span style={{ fontSize: 30, display: 'grid', placeItems: 'center', height: '100%' }}>🏠</span>
                </div>
                <div className="body">
                  <div className="title">出租房屋</div>
                  <div className="desc">本小区房源，写清户型、面积与租金</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {become && (
        <div className="sheet-mask" onClick={() => setBecome(false)}>
          <div className="sheet-card" onClick={(ev) => ev.stopPropagation()} style={{ position: 'relative' }}>
            <button type="button" className="sheet-close" onClick={() => setBecome(false)}>
              ✕
            </button>
            <h3 className="sheet-title">🙋 申请成为邻居达人</h3>
            <div className="sheet-body">
              <div className="sheet-label">服务名称与楼栋</div>
              <input
                className="sheet-field"
                value={bName}
                onChange={(ev) => setBName(ev.target.value)}
                placeholder="例如：陈师傅水电维修（3 栋）"
              />

              <div className="sheet-label">擅长技能类目</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {[
                  ['tutor', '家庭辅导'],
                  ['editing', '剪辑培训'],
                  ['housekeeping', '保洁收纳'],
                  ['hair', '理发'],
                  ['cooking', '上门做饭'],
                ].map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    className={bSkill === k ? 'chip on' : 'chip'}
                    onClick={() => setBSkill(k)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="sheet-label">服务范围（楼栋，可不填）</div>
              <input
                className="sheet-field"
                value={bArea}
                onChange={(ev) => setBArea(ev.target.value)}
                placeholder="例如：1–5 号楼"
              />

              <div className="sheet-label">代表服务项目与参考价（元 / 次）</div>
              <input
                className="sheet-field"
                value={bIntro}
                onChange={(ev) => setBIntro(ev.target.value)}
                placeholder="例如：三菜一汤上门代做"
              />
              <input
                className="sheet-field"
                style={{ marginTop: 8 }}
                value={bPrice}
                onChange={(ev) => setBPrice(ev.target.value)}
                placeholder="参考价：55"
                inputMode="numeric"
              />
            </div>
            <button
              type="button"
              className="sheet-confirm"
              disabled={!canApply}
              onClick={async () => {
                if (!bName.trim()) return setMsg('先写个服务名称');
                try {
                  await applyTalent({
                    skills: [bSkill as 'tutor'],
                    intro: [bName.trim(), bIntro.trim()].filter(Boolean).join(' · '),
                    price_fen: Math.round(Number(bPrice || 0) * 100),
                    price_unit: '次',
                    service_area: bArea.trim(),
                    accepts_home: true,
                  });
                  setBecome(false);
                  setMsg('申请成功！物业审核通过后就能接单');
                  reloadMe();
                } catch (e) {
                  setMsg(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              提交入驻申请
            </button>
          </div>
        </div>
      )}

      {sheetTalent && (
        <div className="sheet-mask" onClick={() => setSheetTalent(null)}>
          <div className="sheet-card" onClick={(ev) => ev.stopPropagation()} style={{ position: 'relative' }}>
            <button type="button" className="sheet-close" onClick={() => setSheetTalent(null)}>
              ✕
            </button>
            <h3 className="sheet-title">立即预约 · {sheetTalent.skill_names.join(' / ')}</h3>
            <div className="sheet-label">已选服务项目</div>
            <div className="sheet-field">
              【{sheetTalent.skill_names[0] || '上门服务'}】{sheetTalent.intro || '按约定内容服务'} · ¥
              {(sheetTalent.price_fen / 100).toFixed(1)}（{sheetTalent.price_unit}）
            </div>
            <div className="sheet-label">选择档期{sheetTalent.accepts_home ? '（可上门）' : ''}</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {sheetSlots.length === 0 && <span className="sheet-field">达人暂未排档期</span>}
              {sheetSlots.map((s) => {
                const label = `${s.start_at.slice(5, 16).replace('T', ' ')}–${s.end_at.slice(11, 16)}`;
                const free = s.state === 'free';
                return (
                  <button
                    key={s.id}
                    type="button"
                    className={pickSlot === s.id && free ? 'chip on' : 'chip'}
                    disabled={!free}
                    onClick={() => setPickSlot(s.id)}
                  >
                    {label}
                    {!free ? `（${s.state_name}）` : ''}
                  </button>
                );
              })}
            </div>
            <div className="sheet-label">服务地址（楼栋/单元，不用写门牌）</div>
            <input
              className="sheet-field"
              value={addr}
              onChange={(ev) => setAddr(ev.target.value)}
              placeholder="比如：3 号楼 2 单元，可在楼下接"
            />
            <div className="sheet-label">期望上门时间</div>
            <input className="sheet-field" value={expect} onChange={(ev) => setExpect(ev.target.value)} />
            <button
              type="button"
              className="sheet-confirm"
              onClick={async () => {
                const slot = sheetSlots.find((s) => s.id === pickSlot && s.state === 'free');
                if (!slot) return setMsg('先选一个可约时段');
                await book(sheetTalent.id, slot.id);
                setSheetTalent(null);
              }}
            >
              确认预约（¥{(sheetTalent.price_fen / 100).toFixed(1)}）
            </button>
          </div>
        </div>
      )}

      {tab === 'idle' && (
        <button type="button" className="fab" onClick={() => setChooseKind(true)}>
          ＋ 发帖
        </button>
      )}
    </div>
  );
}
