// biome-ignore-all lint/a11y/noStaticElementInteractions: 整块卡片/筛选条承载点击，与 sq.html 原型的交互一致
// biome-ignore-all lint/a11y/useKeyWithClickEvents: 同上；触屏场景无键盘导航
import { ArrowUpRight, MapPin, Megaphone, Search, Sparkles } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AppleChipGroup } from '../../../components';
import { useLoad } from '../../../components/useLoad';
import type { Payment } from '../../../pay/api';
import { PaySheet } from '../../../pay/PaySheet';
import { CardCover } from '../CardCover';
import { useCommunityPages } from '../useCommunityPages';
import {
  type Activity,
  applyTalent,
  bookTalent,
  getActivity,
  getTalentOrderPayment,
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
import star from '../covers/announce.webp';
import box from '../covers/box.webp';
import kit from '../covers/kit.webp';
import people from '../covers/neighbors.webp';
import '../community-header.css';

type Tab = 'idle' | 'event' | 'talent';

function moreButton(page: { more: boolean; pending: boolean; error: string; next: () => void }) {
  if (!page.more && !page.error) return null;
  return (
    <button type="button" className="load-more" disabled={page.pending} onClick={page.next}>
      {page.pending ? '加载中…' : page.error ? '重试' : '加载更多'}
    </button>
  );
}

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
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(kw.trim()), 250);
    return () => clearTimeout(timer);
  }, [kw]);
  const [msg, setMsg] = useState('');
  const [toastOk, setToastOk] = useState(true);
  const [slide, setSlide] = useState(0);
  const [busy, setBusy] = useState(0);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [sheetTalent, setSheetTalent] = useState<Talent | null>(null);
  const [sheetSlots, setSheetSlots] = useState<
    { id: number; start_at: string; end_at: string; state: string; state_name: string }[]
  >([]);
  const [expect, setExpect] = useState('本周六上午');
  const [addr, setAddr] = useState('');
  const [pickSlot, setPickSlot] = useState(0);
  const [chooseKind, setChooseKind] = useState(false);
  const [become, setBecome] = useState(false);
  const [bSkill, setBSkill] = useState('tutor');
  const [bIntro, setBIntro] = useState('');
  const [bName, setBName] = useState('');
  const [bArea, setBArea] = useState('');
  const [bPrice, setBPrice] = useState('');
  const canApply = Boolean(bName.trim() && bIntro.trim() && Number(bPrice) > 0);

  const kind = idleFilter === 'goods' || idleFilter === 'house' ? idleFilter : undefined;
  const eventKind = eventFilter === '社区' ? 'activity' : eventFilter === '物业' ? 'notice' : '';
  const itemPage = useCommunityPages<Item>(
    useCallback(
      (cursor, limit) => listItems({ cursor, limit, sort, kind: query ? undefined : kind, q: query }),
      [sort, kind, query],
    ),
  );
  const eventPage = useCommunityPages<Activity>(
    useCallback(
      (cursor, limit) => listActivities({ cursor, limit, kind: query ? '' : eventKind, q: query }),
      [eventKind, query],
    ),
    tab === 'event',
  );
  const talentPage = useCommunityPages<Talent>(
    useCallback((cursor, limit) => listTalents({ cursor, limit, q: query }), [query]),
    tab === 'talent',
  );
  const { rows: items, error: itemErr } = itemPage;
  const { rows: events, error: eventErr } = eventPage;
  const { rows: talents, error: talentErr } = talentPage;
  const [mine] = useLoad<MyItems>(useCallback(() => myItems(), []));
  const [me, reloadMe, profileError] = useLoad(myTalent, [tab]);
  const [orders, reloadOrders, orderError] = useLoad(talentOrders, [tab, me?.status]);
  const [submitting, setSubmitting] = useState(false);
  const status = me?.status;
  const workbench = status === 'active' || status === 'paused';
  const incoming = orders?.as_talent.filter((o) => o.status === 'requested').length ?? 0;
  const doing = orders?.as_talent.filter((o) => o.status === 'accepted').length ?? 0;

  useEffect(() => {
    if (tab !== 'talent') return;
    function refresh() {
      if (document.hidden) return;
      reloadMe();
      if (workbench) reloadOrders();
    }
    const timer = window.setInterval(refresh, 3000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [tab, workbench, reloadMe, reloadOrders]);

  function talentEntry() {
    if (profileError) return { title: '达人状态加载失败', hint: '点击重试', open: reloadMe };
    if (me === undefined || submitting) return { title: '正在查询入驻状态…', hint: '', open: undefined };
    if (workbench)
      return {
        title: '我的接单',
        hint:
          (status === 'paused' ? '暂停接单 · ' : '') +
          (orderError
            ? '点击查看接单记录'
            : orders
              ? `待接单 ${incoming} · 进行中 ${doing} · 管理档期`
              : '正在加载接单信息…'),
        open: () => nav('/s/community/talents/orders'),
      };
    if (status === 'pending') return { title: '入驻审核中', hint: '等待物业审核，点击刷新进度', open: reloadMe };
    if (status === 'off')
      return { title: '重新申请入驻', hint: '当前未上架，点击重新提交资料', open: () => setBecome(true) };
    return { title: '我是达人 · 申请入驻', hint: '展示生活技能，接单赚取邻里外快', open: () => setBecome(true) };
  }
  const entry = talentEntry();
  const myBookings = useMemo(() => {
    const map = new Map<number, TalentOrder>();
    for (const o of orders?.as_buyer || []) {
      if (o.status === 'requested' || o.status === 'accepted') map.set(o.talent_id, o);
    }
    return map;
  }, [orders]);

  const idleList = useMemo<Item[]>(() => {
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
    return items ?? [];
  }, [items, mine, idleFilter]);
  const eventList = events ?? [];
  const searched = query ? { items: items ?? [], events: eventList, talents: talents ?? [] } : null;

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

  async function signup(id: number, full: boolean) {
    setBusy(id);
    setMsg('');
    try {
      const result = await signupActivity(id, full);
      setToastOk(true);
      setMsg(result.waitlisted ? '已加入候补' : result.already ? '报名状态已更新' : '报名成功');
      const updated = await getActivity(id);
      eventPage.setRows((rows) => rows?.map((row) => (row.id === id ? updated : row)));
    } catch (e) {
      setToastOk(false);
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

  async function book(talentId: number, slotId: number) {
    setMsg('');
    try {
      const note = [`地址：${addr || '本小区（面谈）'}`, `期望：${expect}`, '需求：按所选服务上门'].join('；');
      const order = await bookTalent(talentId, slotId, note);
      setToastOk(true);
      setMsg(order.need_pay ? '预约已创建，请完成付款' : '预约成功！达人确认后会通知你');
      setSheetTalent(null);
      reloadOrders();
      setAddr('');
      setExpect('');
      if (order.need_pay) {
        try {
          const info = await getTalentOrderPayment(order.id);
          if (info.payment) setPayment(info.payment);
        } catch {
          setMsg('预约已创建，请到我的预约里继续付款');
        }
      }
    } catch (e) {
      setToastOk(false);
      setMsg(`预约失败：${e instanceof Error ? e.message : String(e)}`);
    }
  }

  useEffect(() => {
    const count = Math.min(3, events?.length || 3);
    setSlide(0);
    if (count < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setSlide((i) => (i + 1) % count), 4000);
    return () => window.clearInterval(timer);
  }, [events?.length]);

  const noticeCount = events?.length || 0;
  const stories = events?.length
    ? events.slice(0, 3).map((e) => ({
        id: e.id,
        tag: e.kind === 'notice' ? '物业通知' : e.source === 'merchant' ? '商家活动' : '社区活动',
        title: e.title,
        sub: `${when(e.starts_at)} · ${e.place || '小区内'}`,
      }))
    : [
        { id: 1, tag: '社区活动', title: '发现身边的活动', sub: '查看活动时间和地点' },
        { id: 2, tag: '物业通知', title: '关注小区新动态', sub: '选择物业分类查看通知' },
        { id: 3, tag: '邻里互助', title: '找邻居帮个忙', sub: '在邻居达人中查找服务' },
      ];
  const current = slide % stories.length;
  const story = stories[current];

  return (
    <div className="sqx">
      <header className="neighborhood">
        <div className="nh-greeting">
          <div>
            <h2>
              <em>Hi~</em> 邻居你好
            </h2>
            <span>
              <MapPin size={14} aria-hidden="true" />
              汉阳澍社区
            </span>
          </div>
          <img src={`${import.meta.env.BASE_URL}demo/butler.webp`} alt="" />
        </div>
        <form
          aria-label="社区搜索"
          className="nh-search"
          onSubmit={(e) => {
            e.preventDefault();
            setKw(kw.trim());
          }}
        >
          <Search size={19} aria-hidden="true" />
          <input
            aria-label="搜索社区"
            placeholder="搜索活动、闲置或达人"
            value={kw}
            onChange={(e) => setKw(e.target.value)}
          />
          <button type="submit">搜索</button>
        </form>
        <div className="nh-features">
          <button type="button" className="nh-mine" aria-label="我的社区" onClick={() => nav('/s/community/mine')}>
            <span>
              <Sparkles size={12} aria-hidden="true" /> 邻里生活
            </span>
            <strong>我的社区</strong>
            <img src={people} alt="" />
            <ArrowUpRight size={22} aria-hidden="true" />
          </button>
          <div className="nh-news">
            <img src={star} alt="" />
            <div className="nh-story">
              <small>{story.tag}</small>
              <strong>{story.title}</strong>
              <span>{story.sub}</span>
            </div>
            <div className="nh-pager">
              {stories.map((item, i) => (
                <button
                  type="button"
                  aria-label={`查看：${item.title}`}
                  key={item.id}
                  aria-pressed={i === current}
                  onClick={() => setSlide(i)}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="nh-categories">
          {(
            [
              ['event', star, '社区活动', '活动与通知'],
              ['idle', box, '闲置出租', '好物与房源'],
              ['talent', kit, '邻居达人', '技能与服务'],
            ] as const
          ).map(([k, icon, title, sub]) => (
            <button type="button" key={k} data-tab={k} aria-pressed={tab === k} onClick={() => setTab(k)}>
              <img src={icon} alt="" />
              <strong>{title}</strong>
              <span>{sub}</span>
            </button>
          ))}
        </div>
      </header>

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
          <i className="notice-dot" />
          {eventPage.more ? '已加载' : '共'} {noticeCount} 条 ›
        </span>
      </div>

      {msg && <div className={toastOk ? 'toast' : 'toast fail'}>{msg}</div>}

      {searched ? (
        <div className="page active">
          <div className="filters">
            <div className="chip on">搜索结果</div>
          </div>
          {!itemErr &&
            !eventErr &&
            !talentErr &&
            items &&
            events &&
            talents &&
            searched.items.length + searched.events.length + searched.talents.length === 0 && (
              <div className="empty">没有匹配的内容，试试更短的关键词</div>
            )}
          {searched.items.map((i) => (
            <div className="card" key={`si${i.id}`} onClick={() => nav(`/s/community/items/${i.id}`)}>
              <div className="thumb">
                <span className="badge-corner">闲置</span>
                <CardCover type="item" text={i.kind === 'house' ? '房屋' : i.title} photos={i.photos} />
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
          {itemErr && <div className="empty">{itemErr}</div>}
          {moreButton(itemPage)}
          {searched.events.map((e) => (
            <div className="card" key={`se${e.id}`} onClick={() => nav(`/s/community/events/${e.id}`)}>
              <div className="thumb">
                <span className="badge-corner">
                  {e.kind === 'notice' ? '通知' : e.source === 'merchant' ? '商家' : '活动'}
                </span>
                <CardCover type="event" text={e.title} photos={e.photos} />
              </div>
              <div className="body">
                <div className="title">{e.title}</div>
                <div className="desc">
                  📍 {e.place || '小区内'} · {when(e.starts_at)}
                </div>
              </div>
            </div>
          ))}
          {eventErr && <div className="empty">{eventErr}</div>}
          {moreButton(eventPage)}
          {searched.talents.map((t) => (
            <div className="card" key={`st${t.id}`}>
              <div className="thumb">
                <span className="badge-corner">达人</span>
                <CardCover type="talent" text={[...t.skill_names, t.intro].join(' ')} photos={t.photos} />
              </div>
              <div className="body">
                <div className="title">{t.skill_names.join(' / ')}</div>
                <div className="desc">{t.intro}</div>
              </div>
            </div>
          ))}
          {talentErr && <div className="empty">{talentErr}</div>}
          {moreButton(talentPage)}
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
                <AppleChipGroup
                  ariaLabel="闲置分类筛选"
                  variant="chips"
                  layout="scroll"
                  options={IDLE_FILTERS.map(([k, label]) => ({ value: k, label }))}
                  value={idleFilter}
                  onChange={setIdleFilter}
                />
              </div>
              <div className="reco" onClick={() => nav('/s/community/item-orders')} style={{ cursor: 'pointer' }}>
                🧾 我的交易 · 我卖出的 / 我买到的 ›
              </div>
              {itemErr && <div className="empty">加载失败：{itemErr}</div>}
              {!items && !itemErr && <div className="empty">正在加载…</div>}
              <div className="sort-row" style={{ margin: '0 0 10px' }}>
                <AppleChipGroup
                  ariaLabel="排序方式"
                  variant="chips"
                  layout="wrap"
                  options={[
                    { value: 'latest', label: '最新' },
                    { value: 'cheap', label: '最便宜' },
                    { value: 'expensive', label: '最贵' },
                  ]}
                  value={sort}
                  onChange={setSort}
                />
              </div>
              {idleList.length === 0 && items && <div className="empty">这里还空着，点右下角发一件</div>}
              {idleList.map((i) => (
                <div className="card card-goods" key={i.id} onClick={() => nav(`/s/community/items/${i.id}`)}>
                  <div className="thumb">
                    <span className="badge-corner">闲置</span>
                    <CardCover type="item" text={i.kind === 'house' ? '房屋' : i.title} photos={i.photos} />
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
              {idleFilter !== 'mine' && moreButton(itemPage)}
            </div>
          )}

          {tab === 'event' && (
            <div className="page active ap-pane-enter">
              <div className="filters">
                <AppleChipGroup
                  ariaLabel="活动分类筛选"
                  variant="chips"
                  layout="scroll"
                  options={EVENT_FILTERS.map(([k, label]) => ({ value: k, label }))}
                  value={eventFilter}
                  onChange={setEventFilter}
                />
              </div>
              {eventErr && <div className="empty">加载失败：{eventErr}</div>}
              {!events && !eventErr && <div className="empty">正在加载…</div>}
              {eventList.length === 0 && events && <div className="empty">当前分类暂无动态</div>}
              {eventList.map((e) => (
                <div className="card" key={e.id} onClick={() => nav(`/s/community/events/${e.id}`)}>
                  <div className="thumb">
                    <span className="badge-corner">
                      {e.kind === 'notice' ? '通知' : e.source === 'merchant' ? '商家' : '活动'}
                    </span>
                    <CardCover type="event" text={e.title} photos={e.photos} />
                  </div>
                  <div className="body">
                    <div className="title">{e.title}</div>
                    <div className="desc">
                      📍 {e.place || '小区内'} · {when(e.starts_at)}
                    </div>
                    {e.source === 'merchant' ? (
                      <div className="tags">
                        <span className="tag t-mint">商家活动</span>
                        <span className="tag">{e.join_mode_name || '查看门店'}</span>
                        <span className="tag">{e.fee_fen ? `¥${e.fee_fen / 100}` : '免费'}</span>
                      </div>
                    ) : e.kind === 'notice' ? (
                      <div className="desc">{e.body}</div>
                    ) : (
                      <div className="tags">
                        <span className="tag t-mint">已报 {e.joined}</span>
                        <span className="tag">{e.capacity ? `限 ${e.capacity} 人` : '不限人数'}</span>
                      </div>
                    )}
                    <div className="bottom">
                      <div>
                        <div className="poster">
                          <span className="avatar">{e.source === 'merchant' ? '商' : '物'}</span>
                          {e.source === 'merchant'
                            ? e.store_name || '商家活动'
                            : e.kind === 'notice'
                              ? '物业通知'
                              : '社区活动'}
                        </div>
                      </div>
                      {e.source === 'merchant' ? (
                        e.store_id ? (
                          <button
                            type="button"
                            className="heart pill"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              nav(`/s/shops/store/${e.store_id}`);
                            }}
                          >
                            看门店
                          </button>
                        ) : null
                      ) : (
                        e.kind !== 'notice' && (
                          <button
                            type="button"
                            className={e.signed ? 'heart pill booked' : 'heart pill'}
                            disabled={busy === e.id || (e.signup_open === false && !e.signed)}
                            onClick={(ev) => {
                              ev.stopPropagation();
                              if (e.signed) nav(`/s/community/events/${e.id}`);
                              else void signup(e.id, e.full);
                            }}
                          >
                            {e.waitlisted
                              ? '候补中'
                              : e.signed
                                ? '已报名'
                                : e.signup_open === false
                                  ? '报名已截止'
                                  : e.full
                                    ? '排队候补'
                                    : '立即报名'}
                          </button>
                        )
                      )}
                    </div>
                  </div>
                </div>
              ))}
              {moreButton(eventPage)}
            </div>
          )}

          {tab === 'talent' && (
            <div className="page active">
              <button
                type="button"
                className={workbench ? 'become-entry is-talent' : 'become-entry'}
                disabled={!entry.open}
                onClick={entry.open}
              >
                <span aria-hidden="true">{workbench ? '📋' : status === 'pending' ? '⏳' : '🙋'}</span>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <strong style={{ display: 'block', fontSize: 15 }}>{entry.title}</strong>
                  <span className="b-sub">{entry.hint}</span>
                </span>
                <span aria-hidden="true">›</span>
              </button>
              {talentErr && <div className="empty">加载失败：{talentErr}</div>}
              {!talents && !talentErr && <div className="empty">正在加载…</div>}
              {talents?.length === 0 && <div className="empty">还没有达人入驻</div>}
              {talents?.map((t) => (
                <div className="card" key={t.id}>
                  <div className="thumb">
                    <span className="badge-corner">邻居</span>
                    <CardCover type="talent" text={[...t.skill_names, t.intro].join(' ')} photos={t.photos} />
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
              {moreButton(talentPage)}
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
              <AppleChipGroup
                ariaLabel="擅长技能类目"
                variant="chips"
                layout="wrap"
                options={[
                  { value: 'tutor', label: '家庭辅导' },
                  { value: 'editing', label: '剪辑培训' },
                  { value: 'housekeeping', label: '保洁收纳' },
                  { value: 'hair', label: '理发' },
                  { value: 'cooking', label: '上门做饭' },
                ]}
                value={bSkill}
                onChange={setBSkill}
              />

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
              disabled={!canApply || submitting}
              onClick={async () => {
                if (!bName.trim()) return setMsg('先写个服务名称');
                try {
                  setSubmitting(true);
                  await applyTalent({
                    skills: [bSkill],
                    intro: [bName.trim(), bIntro.trim()].filter(Boolean).join(' · '),
                    price_fen: Math.round(Number(bPrice || 0) * 100),
                    price_unit: '次',
                    service_area: bArea.trim(),
                    accepts_home: true,
                  });
                  setBecome(false);
                  setToastOk(true);
                  setMsg('申请已提交，物业审核通过后即可接单');
                  reloadMe();
                } catch (e) {
                  setToastOk(false);
                  setMsg(e instanceof Error ? e.message : String(e));
                } finally {
                  setSubmitting(false);
                }
              }}
            >
              {submitting ? '正在提交…' : '提交入驻申请'}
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

      {payment && (
        <PaySheet
          payment={payment}
          onClose={() => {
            setPayment(null);
            setMsg('预约待付款，可在我的预约里继续付款');
          }}
          onPaid={() => {
            setPayment(null);
            setToastOk(true);
            setMsg('付款成功，等达人确认');
            reloadOrders();
          }}
        />
      )}
    </div>
  );
}
