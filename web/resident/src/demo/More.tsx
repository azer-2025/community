import {
  Accessibility,
  AirVent,
  Armchair,
  ArrowDownUp,
  Baby,
  BellRing,
  Bike,
  BriefcaseBusiness,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  ClipboardCheck,
  Copy,
  Droplets,
  ExternalLink,
  GraduationCap,
  HandCoins,
  HeartHandshake,
  HeartPulse,
  Hourglass,
  House,
  KeyRound,
  Landmark,
  LayoutGrid,
  type LucideIcon,
  MapPin,
  Maximize2,
  MessageCircle,
  MessageSquareWarning,
  Package,
  PawPrint,
  Phone,
  Pill,
  Scissors,
  ShieldCheck,
  ShieldPlus,
  Shirt,
  ShoppingBasket,
  ShowerHead,
  Snowflake,
  Soup,
  Sparkles,
  SprayCan,
  Star,
  Stethoscope,
  Toilet,
  Truck,
  WashingMachine,
  Wrench,
  XCircle,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api/client';
import {
  type DemoParcel,
  type DemoPolicy,
  demoApi,
  type LifeAct,
  type LifeBenefits,
  type LifeCatalog,
  type LifeOrder,
  type LifeService,
  type LifeSort,
} from './api';
import { Perks } from './LifeBenefits';
import { LargeTitle } from './Pages';
import Sheet from './Sheet';
import { shortTime, TONE, tone, useToast } from './ui';

/**
 * 二级页：B 已经做完后台和接口、居民端正式页面排在第 3 周的服务（惠民政策 B3-46、生活助手 B3-38、快递 B3-60）。
 * 数据都是真的：生活助手调中台 /api/life/*（服务、下单、订单在运营端，D-115）；政策、快递走 dev_demo（正式居民接口还没有）。
 * 第 3 周 B 的正式页面上线后，服务页入口改指过去，这个文件删掉。
 */

type Load<T> = { data: T | null; error: string };

/** 读一次接口；fetcher 变了（筛选、排序变了）重新读。fetcher 要稳定：模块里的函数，或用 useCallback 包好 */
function useLoad<T>(fetcher: () => Promise<T>): Load<T> {
  const [state, setState] = useState<Load<T>>({ data: null, error: '' });
  useEffect(() => {
    let alive = true;
    fetcher().then(
      (data) => alive && setState({ data, error: '' }),
      (e: unknown) => alive && setState((s) => ({ ...s, error: e instanceof ApiError ? e.message : String(e) })),
    );
    return () => {
      alive = false;
    };
  }, [fetcher]);
  return state;
}

/**
 * 二级页外框：左上角返回、大标题；没有底部菜单，底下留白少一点。
 * overlay（详情面板）放在滚动区外面：放在里面会跟着列表一起滚走，滚过一段再打开，面板和遮罩就盖不到屏幕底部。
 */
function SubPage({
  title,
  back,
  children,
  overlay,
  gray,
}: {
  title: string;
  back: () => void;
  children: ReactNode;
  overlay?: ReactNode;
  /** 浅灰底（iOS 分组页那种），白卡片在上面更显眼 */
  gray?: boolean;
}) {
  return (
    <div className={`dm-page${gray ? ' dm-gray' : ''}`}>
      <div className="dm-edge" />
      <div className="dm-top">
        <button className="dm-cb dm-glass" aria-label="返回" onClick={back}>
          <ChevronLeft size={26} strokeWidth={1.8} />
        </button>
      </div>
      <div className="dm-pscroll dm-sub">
        <LargeTitle title={title} />
        {children}
      </div>
      {overlay}
    </div>
  );
}

const SKELETON_KEYS = ['a', 'b', 'c', 'd'];

function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="dm-cards" role="status" aria-label="加载中">
      {SKELETON_KEYS.slice(0, rows).map((k) => (
        <div key={k} className="dm-pc dm-pc-sk">
          <i className="sk" style={{ width: 70, height: 14 }} />
          <i className="sk" style={{ width: '62%', height: 19 }} />
          <i className="sk" style={{ width: '88%', height: 13 }} />
        </div>
      ))}
    </div>
  );
}

/* ---------------- 惠民政策 ---------------- */

const ALL = '全部';

type Cond = DemoPolicy['condition_rows'][number];
/**
 * 条件的比较方式（backend/app/rules/policy.py 的 OPS）读成人话：≥ ≤ ≠ 照写（年龄 ≥ 80）；
 * 「=」「在其中」直接说值（户籍：汉阳区、武汉市其他区）；「有」「没有」连着值说（残疾：有残疾证）。
 */
function condValue(c: Cond): string {
  if (c.op === '=' || c.op === '在其中') return c.value;
  if (c.op === '有') return c.value ? `有${c.value}` : '有';
  if (c.op === '没有') return c.value ? `没有${c.value}` : '都没有';
  return `${c.op} ${c.value}`;
}
const condText = (c: Cond) => (/^[≥≤≠]$/.test(c.op) ? `${c.field} ${condValue(c)}` : `${c.field}：${condValue(c)}`);

/** 主题的图标和颜色；没列到的主题用通用图标 */
const TOPIC_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  [ALL]: { icon: LayoutGrid, color: '#1c1c1e' },
  养老: { icon: Armchair, color: TONE.orange },
  医保: { icon: Stethoscope, color: TONE.red },
  就业: { icon: BriefcaseBusiness, color: TONE.blue },
  残疾人: { icon: Accessibility, color: TONE.teal },
  公积金: { icon: Landmark, color: TONE.indigo },
  补贴: { icon: HandCoins, color: '#e0a100' },
  社保: { icon: ShieldPlus, color: TONE.green },
  教育: { icon: GraduationCap, color: TONE.purple },
  住房: { icon: House, color: TONE.brown },
};
const TOPIC_OTHER = { icon: Sparkles, color: TONE.gray };
const topicLook = (t: string) => TOPIC_LOOK[t] ?? TOPIC_OTHER;

/** 金额：1.5 万、3,600 */
const wan = (n: number) => (n >= 10000 ? `${+(n / 10000).toFixed(1)} 万` : n.toLocaleString());
const PER: Record<string, string> = { 按月: '/月', 按年: '/年', 一次性: ' 一次性' };
const PAYOUT_WORD: Record<string, string> = {
  按月: '按月发放',
  按年: '每年发放',
  一次性: '一次性发放',
  报销: '可报销',
  减免: '可减免',
};

/**
 * 卡片上的金额。B 的政策表里 amount 是能写成一个数时的金额，有区间的填的是上限（高龄津贴 100～500 填 500），
 * 所以一律写「最高」，不会把上限说成人人都能领的数；写不成数的显示发放方式。
 */
function Amount({ p }: { p: DemoPolicy }) {
  if (!p.amount) return <span className="dm-po-way">{PAYOUT_WORD[p.payout] ?? '看详情'}</span>;
  return (
    <span className="dm-po-amt">
      <small>最高</small>
      <b>
        <i>¥</i>
        {wan(p.amount)}
      </b>
      <small>{PER[p.payout] ?? ''}</small>
    </span>
  );
}

/** 详情顶部的金额行；没金额也没明确发放方式的不写这一行 */
function money(p: DemoPolicy): string {
  if (p.amount) return `最高 ${wan(p.amount)} 元${PER[p.payout] ?? ''}`;
  return PAYOUT_WORD[p.payout] ?? '';
}

export function Policy({ back }: { back: () => void }) {
  const { data, error } = useLoad(demoApi.policies);
  const toast = useToast();
  const [topic, setTopic] = useState(ALL);
  const [open, setOpen] = useState<DemoPolicy | null>(null);
  const items = data?.items ?? [];
  // 主题按条数多少排，多的在前
  const topics = useMemo(() => {
    const n = new Map<string, number>();
    for (const p of items) n.set(p.topic, (n.get(p.topic) ?? 0) + 1);
    return [ALL, ...[...n.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)];
  }, [items]);
  const shown = topic === ALL ? items : items.filter((p) => p.topic === topic);
  const reviewing = items.filter((p) => p.status !== '上架').length;
  const count = (ways: string[]) => items.filter((p) => ways.includes(p.payout)).length;

  return (
    <SubPage title="惠民政策" back={back} overlay={open && <PolicySheet p={open} onClose={() => setOpen(null)} />}>
      {error && <div className="dm-banner">没读到政策：{error}</div>}
      <div className="dm-po-hero">
        <HandCoins className="dm-po-deco" size={150} strokeWidth={1.2} />
        <small>社区帮你整理好的</small>
        <div className="dm-po-n">
          {data ? <b>{items.length}</b> : <i className="sk" style={{ width: 52, height: 40 }} />}
          <span>条居民能申请的政策</span>
        </div>
        <div className="dm-po-stats">
          <span>
            <b>{data ? count(['按月', '按年']) : '–'}</b>按月按年发钱
          </span>
          <span>
            <b>{data ? count(['报销', '减免']) : '–'}</b>报销、减免
          </span>
          <span>
            <b>{data ? count(['一次性']) : '–'}</b>一次性补贴
          </span>
        </div>
        <button
          className="dm-po-ask"
          onClick={() => toast('演示版：按你家情况判断能领哪些，在第 3 周做（匹配引擎 B3-45）')}
        >
          <Sparkles size={17} />
          我家能领哪些
        </button>
      </div>
      {reviewing > 0 && (
        <p className="dm-po-note">
          <i />
          {reviewing} 条还在等街道、社区核对，核对完才算正式上架
        </p>
      )}
      {data && (
        <div className="dm-lf-cats dm-po-cats">
          {topics.map((t) => {
            const { icon: Icon, color } = topicLook(t);
            return (
              <button key={t} className={t === topic ? 'on' : ''} style={tone(color)} onClick={() => setTopic(t)}>
                <span>
                  <Icon size={22} strokeWidth={1.9} />
                </span>
                {t}
              </button>
            );
          })}
        </div>
      )}
      {!data && !error && <ListSkeleton />}
      {data && shown.length === 0 && <div className="dm-empty">这个主题下还没有政策</div>}
      <div className="dm-po-list" key={topic}>
        {shown.map((p, i) => {
          const { icon: Icon, color } = topicLook(p.topic);
          const cond = p.condition_rows[0];
          return (
            <button
              key={p.id}
              className="dm-po-card dm-rise"
              style={{ ...tone(color), '--i': Math.min(i, 8) } as CSSProperties}
              onClick={() => setOpen(p)}
            >
              <span className="dm-po-h">
                <span className="dm-lf-ic">
                  <Icon size={21} strokeWidth={1.9} />
                </span>
                <span className="dm-po-t">
                  <b>{p.name}</b>
                  <small>
                    {p.topic} · {p.region}
                  </small>
                </span>
              </span>
              <span className="dm-po-s">{p.summary}</span>
              <span className="dm-po-f">
                <Amount p={p} />
                {cond && <i>{condText(cond)}</i>}
                <ChevronRight size={18} className="dm-po-go" />
              </span>
            </button>
          );
        })}
      </div>
    </SubPage>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="dm-blk">
      <h4>{title}</h4>
      {children}
    </section>
  );
}

function PolicySheet({ p, onClose }: { p: DemoPolicy; onClose: () => void }) {
  const toast = useToast();
  const groups = useMemo(() => {
    const m = new Map<string, DemoPolicy['condition_rows']>();
    for (const c of p.condition_rows) m.set(c.group_no, [...(m.get(c.group_no) ?? []), c]);
    return [...m.entries()];
  }, [p]);
  return (
    <Sheet title={p.name} onClose={onClose}>
      <div className="dm-po-sh" style={tone(topicLook(p.topic).color)}>
        <span className="dm-pc-k">
          <em>{p.topic}</em>
          {p.region}
        </span>
        {money(p) && <div className="dm-po-shm">{money(p)}</div>}
        <p>{p.summary}</p>
      </div>
      <Block title="能领什么">
        <p>{p.benefit}</p>
        {p.time_limit && <p className="dm-sub-t">办理时限：{p.time_limit}</p>}
      </Block>
      <Block title="谁能申请">
        {groups.length > 1 && <p className="dm-sub-t">满足下面任意一组就行</p>}
        {groups.map(([g, rows]) => (
          <div key={g || '-'} className="dm-conds">
            {groups.length > 1 && <b>{g ? `第 ${g} 组` : '其他'}</b>}
            {rows.map((c) => (
              <div key={`${c.field}${c.value}`} className="dm-cond">
                <span>{c.field}</span>
                <strong>{condValue(c)}</strong>
                {c.note && <small>{c.note}</small>}
              </div>
            ))}
          </div>
        ))}
        <details className="dm-orig">
          <summary>看原文写法</summary>
          <p>{p.eligibility}</p>
        </details>
      </Block>
      {p.exclusive && (
        <Block title="不能同时享受">
          <p>{p.exclusive}</p>
        </Block>
      )}
      {p.material_rows.length > 0 && (
        <Block title="要带的材料">
          <ol className="dm-mat">
            {p.material_rows.map((m) => (
              <li key={m.name}>
                {m.name}
                {(m.copies || m.needed_when) && <small>{[m.copies, m.needed_when].filter(Boolean).join(' · ')}</small>}
              </li>
            ))}
          </ol>
        </Block>
      )}
      {p.channel_rows.length > 0 && (
        <Block title="去哪办">
          {p.channel_rows.map((c) => (
            <div key={c.name} className="dm-ch">
              <em>{c.mode}</em>
              <div>
                <b>{c.name}</b>
                {c.address && (
                  <small>
                    <MapPin size={13} /> {c.address}
                  </small>
                )}
                {c.phone && (
                  <a href={`tel:${c.phone}`}>
                    <Phone size={13} /> {c.phone}
                  </a>
                )}
              </div>
            </div>
          ))}
        </Block>
      )}
      <Block title="依据">
        <p className="dm-sub-t">
          {p.issuer}
          {p.doc_no && ` ${p.doc_no}`} · {p.effective_to ? `${p.effective_to} 前有效` : '长期有效'}
        </p>
      </Block>
      <div className="dm-two dm-sheet-acts">
        <a className="dm-btn dm-btn-l" href={p.url} target="_blank" rel="noreferrer">
          <ExternalLink size={15} />
          看原文
        </a>
        <button
          className="dm-btn dm-btn-blue"
          onClick={() => toast('演示版：按你家情况判断能不能领，在第 3 周做（匹配引擎 B3-45）')}
        >
          <MessageCircle size={15} />
          我能领吗
        </button>
      </div>
    </Sheet>
  );
}

/* ---------------- 生活助手 ---------------- */

const SORTS: { key: LifeSort; label: string }[] = [
  { key: 'default', label: '推荐' },
  { key: 'price_asc', label: '便宜的在前' },
  { key: 'price_desc', label: '贵的在前' },
];

/** 品类的图标和颜色（品类来自运营端 rules.SERVICES）；没列到的用通用图标 */
const CATEGORY_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  [ALL]: { icon: LayoutGrid, color: '#1c1c1e' },
  家政保洁: { icon: SprayCan, color: TONE.teal },
  家电维修: { icon: Wrench, color: TONE.blue },
  家电清洗: { icon: AirVent, color: TONE.indigo },
  居家养老: { icon: HeartHandshake, color: TONE.orange },
  老年助餐: { icon: Soup, color: TONE.orange },
  健康医疗: { icon: Stethoscope, color: TONE.red },
  生鲜商超: { icon: ShoppingBasket, color: TONE.green },
  管道疏通: { icon: Droplets, color: TONE.blue },
  托育托管: { icon: Baby, color: TONE.purple },
  跑腿代办: { icon: Bike, color: TONE.brown },
  开锁换锁: { icon: KeyRound, color: TONE.gray },
  宠物服务: { icon: PawPrint, color: TONE.brown },
  搬家货运: { icon: Truck, color: TONE.orange },
  洗衣洗鞋: { icon: Shirt, color: TONE.indigo },
  上门理发: { icon: Scissors, color: TONE.purple },
};
const OTHER_LOOK = { icon: Package, color: TONE.brown };
const lookOf = (category: string) => CATEGORY_LOOK[category] ?? OTHER_LOOK;

/** 个别服务换个更贴切的图标；没列到的用品类图标 */
const SERVICE_ICON: Record<string, LucideIcon> = {
  '日常保洁 3 小时': Sparkles,
  空调清洗: AirVent,
  空调不制冷检修: Snowflake,
  洗衣机维修: WashingMachine,
  洗衣机清洗: WashingMachine,
  助浴上门: ShowerHead,
  助餐送餐: Soup,
  上门测血压血糖: HeartPulse,
  马桶疏通: Toilet,
  代买药品: Pill,
  代取快递: Package,
};
const iconOf = (s: { service: string; category: string }) => SERVICE_ICON[s.service] ?? lookOf(s.category).icon;

const minutes = (m: number) => (m >= 60 ? `约 ${+(m / 60).toFixed(1)} 小时` : `约 ${m} 分钟`);
const rmb = (n: number) => String(+n.toFixed(2));

/** 订单还在走流程（没完成、没取消）：页面开着时隔几秒刷新一次，运营平台那边一动这里就跟着变 */
const ACTIVE = new Set(['created', 'dispatched', 'accepted', 'serving', 'finished', 'checked']);
const POLL_MS = 4000;

function usePoll(run: () => void, on: boolean) {
  useEffect(() => {
    if (!on) return;
    const t = window.setInterval(() => document.visibilityState === 'visible' && run(), POLL_MS);
    return () => window.clearInterval(t);
  }, [run, on]);
}

type LifeOverlay = { kind: 'book'; s: LifeService } | { kind: 'order'; order: LifeOrder } | null;

const errText = (e: unknown) => (e instanceof ApiError ? e.message : String(e));

export function Life({ back }: { back: () => void }) {
  // 权益：运营端第一次见到这位居民就开居民账户（D-212）。领了券、下单用了券，权益和服务卡上的优惠价都要重读
  const [catalog, setCatalog] = useState<Load<LifeCatalog>>({ data: null, error: '' });
  const loadCatalog = useCallback(() => {
    demoApi.lifeServices().then(
      (data) => setCatalog({ data, error: '' }),
      (e: unknown) => setCatalog((s) => ({ ...s, error: errText(e) })),
    );
  }, []);
  useEffect(loadCatalog, [loadCatalog]);
  const [perks, setPerks] = useState<LifeBenefits | null>(null);
  const [perksError, setPerksError] = useState('');
  const loadPerks = useCallback(() => {
    demoApi.lifeBenefits().then(setPerks, (e: unknown) => setPerksError(errText(e)));
  }, []);
  useEffect(loadPerks, [loadPerks]);
  const [orders, setOrders] = useState<LifeOrder[] | null>(null);
  const [ordersError, setOrdersError] = useState('');
  const loadOrders = useCallback(() => {
    demoApi.lifeOrders().then(
      (r) => {
        setOrders(r.items);
        setOrdersError('');
      },
      (e: unknown) => setOrdersError(errText(e)),
    );
  }, []);
  useEffect(loadOrders, [loadOrders]);
  usePoll(loadOrders, !!orders?.some((o) => ACTIVE.has(o.status)));

  const [category, setCategory] = useState(ALL);
  const [sort, setSort] = useState<LifeSort>('default');
  const [menu, setMenu] = useState(false);
  const [overlay, setOverlay] = useState<LifeOverlay>(null);

  const items = catalog.data?.items ?? [];
  const open = items.filter((s) => s.available);
  const off = items.filter((s) => !s.available && (category === ALL || s.category === category));
  // 只列有服务能下单的品类，按运营端的品类顺序
  const categories = [ALL, ...(catalog.data?.categories ?? []).filter((c) => open.some((s) => s.category === c))];
  const shown = useMemo(() => {
    const list = category === ALL ? open : open.filter((s) => s.category === category);
    if (sort === 'default') return list;
    const pay = (s: LifeService) => s.offer?.pay ?? s.price; // 按居民实付排
    return [...list].sort((a, b) => (sort === 'price_asc' ? pay(a) - pay(b) : pay(b) - pay(a)));
  }, [open, category, sort]);
  // 进行中的排前面，其余按下单时间倒序（接口已经是倒序）
  const myOrders = useMemo(
    () => [...(orders ?? [])].sort((a, b) => Number(ACTIVE.has(b.status)) - Number(ACTIVE.has(a.status))),
    [orders],
  );

  const showOrder = (order: LifeOrder) => setOverlay({ kind: 'order', order });
  // 订单详情每次刷新都会回调这里；要稳定，不然列表每次重绘都会重置详情的定时刷新
  const changed = useCallback((order: LifeOrder) => {
    setOrders((list) => (list ?? []).map((o) => (o.no === order.no ? order : o)));
  }, []);
  const booked = (order: LifeOrder) => {
    setOrders((list) => [order, ...(list ?? [])]);
    if (order.discount) {
      // 用掉了券，权益和优惠价跟着变
      loadPerks();
      loadCatalog();
    }
  };

  return (
    <SubPage
      title="生活助手"
      back={back}
      overlay={
        overlay?.kind === 'book' ? (
          <BookSheet
            s={overlay.s}
            onBooked={(order) => {
              booked(order);
              showOrder(order);
            }}
            onClose={() => setOverlay(null)}
          />
        ) : overlay?.kind === 'order' ? (
          <OrderSheet
            key={overlay.order.no}
            first={overlay.order}
            onChanged={changed}
            onClose={() => setOverlay(null)}
          />
        ) : null
      }
    >
      <div className="dm-lf-trust">
        <ShieldCheck size={20} />
        <span>
          <b>平台统一价，资质核验过的服务商</b>
          <small>下单后系统派单，上门前可以免费取消</small>
        </span>
      </div>
      {(catalog.error || ordersError || perksError) && (
        <div className="dm-banner">没读到：{catalog.error || ordersError || perksError}</div>
      )}
      <Perks
        b={perks}
        onClaimed={(b) => {
          setPerks(b);
          loadCatalog();
        }}
      />
      {myOrders.length > 0 && (
        <>
          <div className="dm-lf-bar dm-od-bar">
            <b>我的订单</b>
            <small>
              {myOrders.some((o) => ACTIVE.has(o.status))
                ? `${myOrders.filter((o) => ACTIVE.has(o.status)).length} 单进行中`
                : `共 ${myOrders.length} 单`}
            </small>
          </div>
          <div className="dm-od-strip">
            {myOrders.map((o, i) => (
              <OrderChip key={o.no} o={o} i={i} onOpen={() => showOrder(o)} />
            ))}
          </div>
        </>
      )}
      {catalog.data && (
        <div className="dm-lf-cats">
          {categories.map((c) => {
            const { icon: Icon, color } = lookOf(c);
            return (
              <button key={c} className={c === category ? 'on' : ''} style={tone(color)} onClick={() => setCategory(c)}>
                <span>
                  <Icon size={24} strokeWidth={1.9} />
                </span>
                {c}
              </button>
            );
          })}
        </div>
      )}
      <div className="dm-lf-bar">
        <b>{catalog.data ? `${shown.length} 项服务` : ' '}</b>
        <SortMenu value={sort} open={menu} setOpen={setMenu} onChange={setSort} />
      </div>
      {!catalog.data && !catalog.error && <ListSkeleton rows={3} />}
      {catalog.data && shown.length === 0 && <div className="dm-empty">这一类暂时没有能下单的服务</div>}
      <div className="dm-lf-list" key={`${category}:${sort}:${catalog.data ? 1 : 0}`}>
        {shown.map((s, i) => (
          <ServiceCard key={s.service} s={s} i={i} onOpen={() => setOverlay({ kind: 'book', s })} />
        ))}
      </div>
      {off.length > 0 && (
        <>
          <div className="dm-lf-st dm-lf-off-t">暂未开通 · 服务商入驻后就能下单</div>
          <div className="dm-lf-off">
            {off.map((s) => {
              const Icon = iconOf(s);
              return (
                <span key={s.service}>
                  <Icon size={16} />
                  {s.service}
                </span>
              );
            })}
          </div>
        </>
      )}
    </SubPage>
  );
}

/** 排序：点开从按钮处弹出的菜单（iOS 下拉菜单那样从右上角长出来），选完收起 */
function SortMenu({
  value,
  open,
  setOpen,
  onChange,
}: {
  value: LifeSort;
  open: boolean;
  setOpen: (v: boolean) => void;
  onChange: (v: LifeSort) => void;
}) {
  const label = SORTS.find((s) => s.key === value)?.label;
  return (
    <div className={`dm-menu-w${open ? ' open' : ''}`}>
      <button className="dm-sortb" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ArrowDownUp size={15} />
        {label}
        <ChevronDown size={15} className="dm-sortb-c" />
      </button>
      <button className="dm-menu-dim" aria-label="收起" tabIndex={-1} onClick={() => setOpen(false)} />
      <div className="dm-menu" role="menu" inert={!open}>
        {SORTS.map((s) => (
          <button
            key={s.key}
            role="menuitemradio"
            aria-checked={s.key === value}
            onClick={() => {
              onChange(s.key);
              setOpen(false);
            }}
          >
            <Check size={17} className={s.key === value ? '' : 'off'} />
            {s.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ServiceCard({ s, i, onOpen }: { s: LifeService; i: number; onOpen: () => void }) {
  const Icon = iconOf(s);
  const best = Math.max(...s.providers.map((p) => p.rating));
  return (
    <button className="dm-lf-card dm-rise" style={{ '--i': Math.min(i, 8) } as CSSProperties} onClick={onOpen}>
      <div className="dm-lf-h">
        <span className="dm-lf-ic" style={tone(lookOf(s.category).color)}>
          <Icon size={22} strokeWidth={1.9} />
        </span>
        <span className="dm-lf-t">
          <b>{s.service}</b>
          <small>
            {s.category} · {minutes(s.minutes)}
          </small>
        </span>
        <span className="dm-lf-p">
          {s.offer && <s>¥{rmb(s.price)}</s>}
          <b>
            <i>¥</i>
            {rmb(s.offer?.pay ?? s.price)}
          </b>
          <small>/{s.unit}</small>
        </span>
      </div>
      <div className="dm-lf-tags">
        <i className="dm-lf-rate">
          <Star size={12} fill="currentColor" strokeWidth={0} />
          {best.toFixed(1)}
        </i>
        {s.offer && (
          <i className="dm-lf-save">
            {s.offer.label} · 省 ¥{rmb(s.offer.off)}
          </i>
        )}
        <i>{s.providers.length} 家服务商可接</i>
      </div>
    </button>
  );
}

/* ---- 预约：选日子、选钟点 ---- */

const DAYS = 7;
const HOURS = [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
const LEAD_MS = 30 * 60_000; // 运营端规则：最早下单后 30 分钟上门（rules.APPOINT_RANGE）
const WEEK = '日一二三四五六';

function dayStart(offset: number): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + offset);
  return d;
}
const dayName = (offset: number, d: Date) => ['今天', '明天', '后天'][offset] ?? `周${WEEK[d.getDay()]}`;
const slotAt = (day: number, hour: number) => {
  const d = dayStart(day);
  d.setHours(hour);
  return d;
};
const slotOk = (day: number, hour: number) => slotAt(day, hour).getTime() >= Date.now() + LEAD_MS;

function BookSheet({
  s,
  onBooked,
  onClose,
}: {
  s: LifeService;
  onBooked: (o: LifeOrder) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const home = useLoad(demoApi.home);
  // 今天已经约不上了（太晚），默认停在明天
  const [day, setDay] = useState(() => (HOURS.some((h) => slotOk(0, h)) ? 0 : 1));
  const [hour, setHour] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const Icon = iconOf(s);
  const when = hour === null ? null : slotAt(day, hour);
  const pay = s.offer?.pay ?? s.price;

  const book = () => {
    if (!when) return;
    setBusy(true);
    demoApi.lifeBook(s.service, when).then(
      (o) => {
        navigator.vibrate?.(12);
        onBooked(o);
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : String(e));
      },
    );
  };

  return (
    <Sheet title={s.service} onClose={onClose} fit>
      <div className="dm-lf-sh" style={tone(lookOf(s.category).color)}>
        <span className="dm-lf-ic">
          <Icon size={24} strokeWidth={1.9} />
        </span>
        <span className="dm-lf-t">
          <b>{s.category}</b>
          <small>{minutes(s.minutes)}</small>
        </span>
        <span className="dm-lf-p dm-lf-big">
          {s.offer && <s>¥{rmb(s.price)}</s>}
          <b>
            <i>¥</i>
            {rmb(pay)}
          </b>
          <small>/{s.unit}</small>
        </span>
      </div>

      <div className="dm-lf-st">什么时候上门</div>
      <div className="dm-bk-days">
        {Array.from({ length: DAYS }, (_, i) => {
          const d = dayStart(i);
          const full = !HOURS.some((h) => slotOk(i, h));
          return (
            <button
              key={d.getTime()}
              className={i === day ? 'on' : ''}
              disabled={full}
              onClick={() => {
                setDay(i);
                setHour(null);
              }}
            >
              <b>{dayName(i, d)}</b>
              <small>
                {d.getMonth() + 1}/{d.getDate()}
              </small>
            </button>
          );
        })}
      </div>
      <div className="dm-bk-hours" key={day}>
        {HOURS.map((h) => (
          <button key={h} className={h === hour ? 'on' : ''} disabled={!slotOk(day, h)} onClick={() => setHour(h)}>
            {String(h).padStart(2, '0')}:00
          </button>
        ))}
      </div>

      <dl className="dm-lf-facts">
        {s.offer && (
          <div>
            <dt>优惠</dt>
            <dd>
              {s.offer.note}，原价 ¥{rmb(s.price)}，省 ¥{rmb(s.offer.off)}
            </dd>
          </div>
        )}
        <div>
          <dt>地址</dt>
          <dd>{home.data?.house ?? '本户登记的房屋'}</dd>
        </div>
        <div>
          <dt>派单</dt>
          <dd>
            下单后系统派给评分高、手上不忙的一家：
            {s.providers.map((p) => `${p.name} ★${p.rating.toFixed(1)}`).join('、')}
          </dd>
        </div>
        <div>
          <dt>取消</dt>
          <dd>师傅上门前可以取消，全额退款</dd>
        </div>
      </dl>

      <div className="dm-sheet-acts">
        <button className="dm-btn dm-btn-lg dm-wide dm-btn-blue" disabled={!when || busy} onClick={book}>
          {busy
            ? '正在下单…'
            : when
              ? `预约 ${dayName(day, when)} ${String(hour).padStart(2, '0')}:00 · ¥${rmb(pay)}`
              : '先选上门时间'}
        </button>
      </div>
      <p className="dm-bk-note">演示环境不扣款。下单后运营平台「派单履约」里马上能看到这一单。</p>
    </Sheet>
  );
}

/* ---- 订单 ---- */

const STATUS_LOOK: Record<string, { icon: LucideIcon; color: string; say: (o: LifeOrder) => string }> = {
  created: { icon: Hourglass, color: TONE.orange, say: () => '正在给你找服务商' },
  dispatched: { icon: Hourglass, color: TONE.orange, say: (o) => `已派给${o.provider}，等对方接单` },
  accepted: {
    icon: CalendarClock,
    color: TONE.blue,
    say: (o) => `${o.provider}会在 ${shortTime(o.appointment_at)} 上门`,
  },
  serving: { icon: Wrench, color: TONE.teal, say: (o) => `${o.provider}的师傅正在服务` },
  finished: { icon: ClipboardCheck, color: TONE.indigo, say: () => '师傅说做完了，看看满不满意' },
  checked: { icon: Star, color: TONE.indigo, say: () => '给这次服务打个分吧' },
  closed: {
    icon: CircleCheck,
    color: TONE.green,
    say: (o) => (o.rating ? `你打了 ${o.rating} 星，谢谢评价` : '服务已完成'),
  },
  cancelled: { icon: XCircle, color: TONE.gray, say: (o) => `已取消：${o.cancel_reason}` },
};
const statusLook = (s: string) => STATUS_LOOK[s] ?? STATUS_LOOK.created;

function OrderChip({ o, i, onOpen }: { o: LifeOrder; i: number; onOpen: () => void }) {
  const look = statusLook(o.status);
  const Icon = look.icon;
  return (
    <button
      className="dm-od dm-rise"
      style={{ ...tone(look.color), '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <span className="dm-od-s">
        <Icon size={14} strokeWidth={2.2} />
        {o.status_text}
        {o.overdue && <em>超时</em>}
      </span>
      <b>{o.service}</b>
      <small>{o.status === 'accepted' ? `${shortTime(o.appointment_at)} 上门` : (o.provider ?? '派单中')}</small>
    </button>
  );
}

const CANCEL_REASONS = ['时间不合适', '不需要了', '下错了'];

function OrderSheet({
  first,
  onChanged,
  onClose,
}: {
  first: LifeOrder;
  onChanged: (o: LifeOrder) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const [o, setO] = useState(first);
  const [mode, setMode] = useState<'' | 'cancel' | 'redo' | 'complain'>('');
  const [text, setText] = useState('');
  const [stars, setStars] = useState(0);
  const [busy, setBusy] = useState(false);
  const refresh = useCallback(() => {
    demoApi.lifeOrder(first.no).then((n) => {
      setO(n);
      onChanged(n);
    });
  }, [first.no, onChanged]);
  usePoll(refresh, ACTIVE.has(o.status));

  const act = (a: LifeAct, body: { reason?: string; passed?: boolean; stars?: number }, done: string) => {
    setBusy(true);
    demoApi.lifeAct(o.no, a, body).then(
      (n) => {
        setBusy(false);
        setO(n);
        onChanged(n);
        setMode('');
        setText('');
        navigator.vibrate?.(12);
        toast(done);
      },
      (e: unknown) => {
        setBusy(false);
        toast(e instanceof ApiError ? e.message : String(e));
      },
    );
  };

  const look = statusLook(o.status);
  const Icon = look.icon;
  const can = (a: LifeAct) => o.actions.includes(a);
  const now = o.steps.findIndex((s) => !s.at);

  return (
    <Sheet title="订单详情" onClose={onClose} fit>
      <div className="dm-os-hero" style={tone(look.color)}>
        <span className="dm-os-ic" key={o.status}>
          <Icon size={26} strokeWidth={2} />
        </span>
        <span className="dm-lf-t">
          <b>
            {o.status_text}
            {o.overdue && <em className="dm-os-late">已超时</em>}
          </b>
          <small>{look.say(o)}</small>
        </span>
      </div>

      {o.status !== 'cancelled' && (
        <ol className="dm-os-steps">
          {o.steps.map((s, i) => (
            <li key={s.text} className={s.at ? 'on' : i === now ? 'now' : ''}>
              <i />
              <b>{s.text}</b>
              <small>{s.at ? hm(s.at) : ''}</small>
            </li>
          ))}
        </ol>
      )}

      <dl className="dm-lf-facts">
        <div>
          <dt>服务</dt>
          <dd>
            {o.service} · {o.discount ? '实付 ' : ''}¥{rmb(o.pay)}
          </dd>
        </div>
        {o.discount > 0 && (
          <div>
            <dt>优惠</dt>
            <dd>
              {o.discount_note}，原价 ¥{rmb(o.amount)}，省 ¥{rmb(o.discount)}
            </dd>
          </div>
        )}
        <div>
          <dt>上门</dt>
          <dd>{shortTime(o.appointment_at)}</dd>
        </div>
        <div>
          <dt>地址</dt>
          <dd>{o.address}</dd>
        </div>
        {o.complaint && (
          <div>
            <dt>投诉</dt>
            <dd>客服在跟进：{o.complaint.status_text}</dd>
          </div>
        )}
        {o.comment && (
          <div>
            <dt>评价</dt>
            <dd>{o.comment}</dd>
          </div>
        )}
        <div>
          <dt>单号</dt>
          <dd className="dm-os-no">{o.no}</dd>
        </div>
      </dl>

      {can('check') && mode !== 'redo' && (
        <div className="dm-sheet-acts dm-two">
          <button className="dm-btn dm-btn-lg dm-btn-l" disabled={busy} onClick={() => setMode('redo')}>
            有问题，返工
          </button>
          <button
            className="dm-btn dm-btn-lg dm-btn-blue"
            disabled={busy}
            onClick={() => act('check', { passed: true }, '已验收')}
          >
            验收通过
          </button>
        </div>
      )}

      {can('rate') && (
        <div className="dm-os-rate">
          <fieldset className="dm-os-stars" aria-label="打分">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                aria-pressed={n <= stars}
                aria-label={`${n} 星`}
                className={n <= stars ? 'on' : ''}
                onClick={() => setStars(n)}
              >
                <Star size={34} strokeWidth={1.6} />
              </button>
            ))}
          </fieldset>
          {stars > 0 && stars <= 2 && <p className="dm-bk-note">2 星及以下会转给客服，跟服务商核实后联系你</p>}
          <textarea
            className="dm-os-input"
            rows={2}
            maxLength={200}
            placeholder="说说这次服务（选填）"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <button
            className="dm-btn dm-btn-lg dm-wide dm-btn-blue"
            disabled={!stars || busy}
            onClick={() => act('rate', { stars, reason: text.trim() }, '谢谢你的评价')}
          >
            提交评价
          </button>
        </div>
      )}

      {mode === 'redo' || mode === 'complain' ? (
        <div className="dm-os-form">
          <div className="dm-lf-st">
            {mode === 'redo' ? '哪里没做好？师傅会回来返工' : '遇到了什么问题？客服会联系你'}
          </div>
          <textarea
            className="dm-os-input"
            rows={3}
            maxLength={200}
            autoFocus
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="dm-sheet-acts dm-two">
            <button className="dm-btn dm-btn-lg dm-btn-l" onClick={() => setMode('')}>
              算了
            </button>
            <button
              className="dm-btn dm-btn-lg dm-btn-blue"
              disabled={!text.trim() || busy}
              onClick={() =>
                mode === 'redo'
                  ? act('check', { passed: false, reason: text.trim() }, '已通知师傅返工')
                  : act('complain', { reason: text.trim() }, '投诉已提交，客服会联系你')
              }
            >
              提交
            </button>
          </div>
        </div>
      ) : mode === 'cancel' ? (
        <div className="dm-os-form">
          <div className="dm-lf-st">为什么取消？</div>
          <div className="dm-os-reasons">
            {CANCEL_REASONS.map((r) => (
              <button key={r} disabled={busy} onClick={() => act('cancel', { reason: r }, '订单已取消')}>
                {r}
              </button>
            ))}
          </div>
          <button className="dm-os-link" onClick={() => setMode('')}>
            不取消了
          </button>
        </div>
      ) : (
        (can('urge') || can('cancel') || can('complain')) && (
          <div className="dm-os-more">
            {can('urge') && (
              <button disabled={busy} onClick={() => act('urge', {}, '已催服务商抓紧')}>
                <BellRing size={17} />
                催一下{o.urges > 0 ? `（已催 ${o.urges} 次）` : ''}
              </button>
            )}
            {can('complain') && (
              <button onClick={() => setMode('complain')}>
                <MessageSquareWarning size={17} />
                投诉
              </button>
            )}
            {can('cancel') && (
              <button className="dm-os-bad" onClick={() => setMode('cancel')}>
                <XCircle size={17} />
                取消订单
              </button>
            )}
          </div>
        )
      )}
    </Sheet>
  );
}

/* ---------------- 快递驿站 ---------------- */

/** 快递公司的品牌色（rules/parcels.py CARRIERS），没列到的灰色 */
const CARRIER_COLOR: Record<string, string> = {
  中通: '#2463d9',
  圆通: '#6a35c4',
  韵达: '#e8a400',
  申通: '#f07c00',
  极兔: '#e2231a',
  顺丰: '#1f1f1f',
  京东: '#d9261c',
  邮政: '#0a8a43',
  德邦: '#1d3f91',
};
const carrierColor = (c: string) => CARRIER_COLOR[c] ?? TONE.gray;

/** 入库时间 → 「今天到」「昨天到」「放了 3 天」（按北京时间的日历天算） */
function stayText(iso: string): string {
  const day = (d: Date) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
  const n = day(new Date()) - day(new Date(iso));
  return n <= 0 ? '今天到' : n === 1 ? '昨天到' : `放了 ${n} 天`;
}
const hm = (iso: string) => shortTime(iso).split(' ')[1];

/** 复制到剪贴板。测试服务器是 http，浏览器在非 https 页面不给 navigator.clipboard，只能走 execCommand */
function copyText(text: string): boolean {
  if (window.isSecureContext && navigator.clipboard) {
    void navigator.clipboard.writeText(text);
    return true;
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  ta.remove();
  return ok;
}

export function Parcels({ back }: { back: () => void }) {
  const { data, error } = useLoad(demoApi.parcels);
  const [show, setShow] = useState<DemoParcel | null>(null);
  const waiting = (data?.items ?? []).filter((p) => p.status === 'waiting');
  const picked = (data?.items ?? []).filter((p) => p.status !== 'waiting');
  const oldest = waiting.at(-1);
  return (
    <SubPage title="快递驿站" back={back} gray overlay={show && <ShowCode p={show} onClose={() => setShow(null)} />}>
      {error && <div className="dm-banner">没读到快递：{error}</div>}
      <div className={`dm-pk-hero${data && waiting.length === 0 ? ' done' : ''}`}>
        <div className="dm-pk-hero-t">
          <small>{data && waiting.length === 0 ? '全部取完了' : '等你去取'}</small>
          <div className="dm-pk-n">
            {data ? (
              <b key={waiting.length}>{waiting.length}</b>
            ) : (
              <i className="sk" style={{ width: 40, height: 48 }} />
            )}
            <span>件</span>
          </div>
          <p>
            {!data
              ? ' '
              : oldest
                ? `最早一件${stayText(oldest.in_at).replace('放了', '已放')}，到驿站报取件码就能取`
                : '新快递入库会出现在这里'}
          </p>
        </div>
        <ParcelArt count={waiting.length} />
      </div>

      {!data && !error && <ListSkeleton rows={2} />}
      {waiting.length > 0 && (
        <div className="dm-lf-bar">
          <b>取件码</b>
          <span className="dm-pk-hint">点码可以复制</span>
        </div>
      )}
      <div className="dm-pk-list">
        {waiting.map((p, i) => (
          <Ticket key={p.id} p={p} i={i} onShow={() => setShow(p)} />
        ))}
      </div>

      {picked.length > 0 && (
        <>
          <div className="dm-lf-bar">
            <b>最近取走的</b>
            <span className="dm-pk-hint">近 7 天</span>
          </div>
          <div className="dm-pk-done">
            {picked.map((p) => (
              <div key={p.id} className="dm-pk-d">
                <span className="dm-pk-logo sm" style={tone(carrierColor(p.carrier))}>
                  {p.carrier.slice(0, 1)}
                </span>
                <span className="dm-lf-t">
                  <b>
                    {p.carrier} · 尾号 {p.tracking_tail}
                  </b>
                  <small>{shortTime(p.out_at)} 取走</small>
                </span>
                <span className="dm-pk-ok">
                  <Check size={14} strokeWidth={3} />
                  已取
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </SubPage>
  );
}

/** 一件待取：像一张取件小票，上半是快递信息和进度，虚线撕口下面是大号取件码 */
function Ticket({ p, i, onShow }: { p: DemoParcel; i: number; onShow: () => void }) {
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(t);
  }, [copied]);
  const copy = () => {
    if (!copyText(p.pickup_code)) {
      toast('这个浏览器不让复制，长按取件码手动复制');
      return;
    }
    navigator.vibrate?.(12);
    setCopied(true);
  };
  return (
    <div className="dm-tkt dm-rise" style={{ ...tone(carrierColor(p.carrier)), '--i': i } as CSSProperties}>
      <div className="dm-tkt-top">
        <span className="dm-pk-logo">{p.carrier.slice(0, 1)}</span>
        <span className="dm-lf-t">
          <b>{p.carrier}快递</b>
          <small>运单尾号 {p.tracking_tail}</small>
        </span>
        <em className="dm-tkt-age">{stayText(p.in_at)}</em>
      </div>
      <ol className="dm-tkt-track">
        <li className="on">
          <i />
          到驿站<small>{hm(p.in_at)}</small>
        </li>
        <li className="now">
          <i />
          等你取<small>现在</small>
        </li>
        <li>
          <i />
          取走<small>报码取件</small>
        </li>
      </ol>
      <div className="dm-tkt-cut" />
      <div className="dm-tkt-b">
        <button
          className={`dm-tkt-code${copied ? ' copied' : ''}`}
          onClick={copy}
          aria-label={`复制取件码 ${p.pickup_code}`}
        >
          <small>取件码</small>
          <b>{p.pickup_code}</b>
          <span className="dm-tkt-cp">
            {copied ? <Check size={15} strokeWidth={2.6} /> : <Copy size={15} />}
            {copied ? '已复制' : '复制'}
          </span>
        </button>
        <button className="dm-tkt-show" onClick={onShow} aria-label="出示取件码">
          <Maximize2 size={20} />
        </button>
      </div>
    </div>
  );
}

/** 出示取件码：放大到整屏宽，到驿站举给店员看 */
function ShowCode({ p, onClose }: { p: DemoParcel; onClose: () => void }) {
  return (
    <Sheet title="出示取件码" onClose={onClose} fit>
      <div className="dm-show" style={tone(carrierColor(p.carrier))}>
        <span className="dm-pk-logo lg">{p.carrier.slice(0, 1)}</span>
        <small>
          {p.carrier}快递 · 运单尾号 {p.tracking_tail}
        </small>
        <div className="dm-show-code">
          {[...p.pickup_code].map((ch, k) => (
            // 取件码按位拆开逐个弹出；同一个码里字符会重复，只能用位置当 key
            // biome-ignore lint/suspicious/noArrayIndexKey: 取件码的字符按位置排，没有别的稳定 key
            <span key={k} style={{ '--k': k } as CSSProperties}>
              {ch}
            </span>
          ))}
        </div>
        <p>把屏幕给驿站店员看，或者报这个码</p>
      </div>
    </Sheet>
  );
}

/** 头图：手绘的一摞牛皮纸快递箱，件数多就多叠一个 */
function ParcelArt({ count }: { count: number }) {
  return (
    <svg className="dm-pk-art" viewBox="0 0 132 120" aria-hidden="true">
      <defs>
        <linearGradient id="pkTop" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f6d9a8" />
          <stop offset="1" stopColor="#e9bd7c" />
        </linearGradient>
        <linearGradient id="pkL" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#d9a35c" />
          <stop offset="1" stopColor="#c98b42" />
        </linearGradient>
        <linearGradient id="pkR" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#c48443" />
          <stop offset="1" stopColor="#ad6f31" />
        </linearGradient>
      </defs>
      <ellipse cx="66" cy="110" rx="50" ry="7" fill="rgba(30,60,140,.12)" />
      {/* 下面的大箱子 */}
      <g className="dm-pk-box b1">
        <path d="M18 58 L66 80 L66 112 L18 90 Z" fill="url(#pkL)" />
        <path d="M66 80 L114 58 L114 90 L66 112 Z" fill="url(#pkR)" />
        <path d="M18 58 L66 36 L114 58 L66 80 Z" fill="url(#pkTop)" />
        <path d="M42 47 L90 69 L90 76 L42 54 Z" fill="#fff" opacity=".55" />
        <path d="M78 74 L104 62 L104 70 L78 82 Z" fill="#fff" opacity=".9" />
        <path d="M82 75 L100 67 M82 78 L94 72.5" stroke="#c4cad6" strokeWidth="1.2" />
      </g>
      {/* 上面叠的小箱子：两件以上才有 */}
      {count > 1 && (
        <g className="dm-pk-box b2">
          <path d="M40 30 L66 42 L66 60 L40 48 Z" fill="url(#pkL)" />
          <path d="M66 42 L92 30 L92 48 L66 60 Z" fill="url(#pkR)" />
          <path d="M40 30 L66 18 L92 30 L66 42 Z" fill="url(#pkTop)" />
          <path d="M53 24 L79 36 L79 40 L53 28 Z" fill="#fff" opacity=".55" />
        </g>
      )}
      {/* 右上角的蓝色提醒点 */}
      {count > 0 && (
        <g className="dm-pk-ping">
          <circle cx="112" cy="22" r="13" fill="#0a84ff" />
          <text x="112" y="27" textAnchor="middle" fontSize="14" fontWeight="700" fill="#fff">
            {count}
          </text>
        </g>
      )}
    </svg>
  );
}
