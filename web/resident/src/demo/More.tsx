import {
  Accessibility,
  AirVent,
  Armchair,
  ArrowDownUp,
  Blinds,
  BriefcaseBusiness,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CookingPot,
  ExternalLink,
  Footprints,
  GraduationCap,
  HandCoins,
  House,
  Landmark,
  LayoutGrid,
  type LucideIcon,
  MapPin,
  MessageCircle,
  Package,
  Phone,
  Refrigerator,
  ShieldCheck,
  ShieldPlus,
  Shirt,
  Sparkles,
  SprayCan,
  Stethoscope,
  Truck,
  Wrench,
} from 'lucide-react';
import { type CSSProperties, type ReactNode, useCallback, useEffect, useMemo, useState } from 'react';
import { ApiError } from '../api/client';
import { type DemoParcel, type DemoPolicy, demoApi, type LifeService, type LifeSort } from './api';
import { LargeTitle } from './Pages';
import Sheet from './Sheet';
import { shortTime, TONE, tone, useToast } from './ui';

/**
 * 二级页：B 已经做完后台和接口、居民端正式页面排在第 3 周的服务（惠民政策 B3-46、生活助手 B3-38、快递 B3-60）。
 * 数据都是真的：生活助手直接调 B 的居民端接口 /api/life/services；政策、快递走 dev_demo（正式居民接口还没有）。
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
}: {
  title: string;
  back: () => void;
  children: ReactNode;
  overlay?: ReactNode;
}) {
  return (
    <div className="dm-page">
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

/** 分 → 「45」「8.5」 */
const yuan = (fen: number) => String(Number((fen / 100).toFixed(2)));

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

/** 大类的图标和颜色；接口返回了没列在这里的大类，用通用图标 */
const CATEGORY_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  [ALL]: { icon: LayoutGrid, color: '#1c1c1e' },
  保洁: { icon: SprayCan, color: TONE.teal },
  家电维修: { icon: Wrench, color: TONE.blue },
  搬家: { icon: Truck, color: TONE.orange },
  洗衣: { icon: Shirt, color: TONE.indigo },
};
const OTHER_LOOK = { icon: Package, color: TONE.brown };
const lookOf = (category: string) => CATEGORY_LOOK[category] ?? OTHER_LOOK;

/** 服务项目的图标（项目名来自 B 的 rules/life.py ITEMS）；没列到的用所属大类的图标 */
const ITEM_ICON: Record<string, LucideIcon> = {
  日常保洁: Sparkles,
  深度保洁: SprayCan,
  油烟机清洗: CookingPot,
  空调清洗: AirVent,
  '冰箱、洗衣机清洗': Refrigerator,
  家电维修上门检测: Wrench,
  小型搬家: Truck,
  单件搬运: Package,
  '衣物干洗、水洗': Shirt,
  鞋类清洗: Footprints,
  '窗帘、地毯清洗': Blinds,
};

type LifeGroup = { item: string; category: string; rows: LifeService[] };

export function Life({ back }: { back: () => void }) {
  const meta = useLoad(demoApi.lifeMeta);
  const [category, setCategory] = useState(ALL);
  const [sort, setSort] = useState<LifeSort>('default');
  const fetchList = useCallback(() => demoApi.lifeServices(category === ALL ? '' : category, sort), [category, sort]);
  const list = useLoad(fetchList);
  const [open, setOpen] = useState<LifeService | null>(null);
  const categories = meta.data ? [ALL, ...Object.keys(meta.data.catalog)] : [];

  // 接口已按服务项目排好（项目内再按排序方式排），同一个项目收成一张卡
  const groups = useMemo(() => {
    const out: LifeGroup[] = [];
    for (const s of list.data?.items ?? []) {
      const last = out.at(-1);
      if (last?.item === s.item) last.rows.push(s);
      else out.push({ item: s.item, category: s.category, rows: [s] });
    }
    return out;
  }, [list.data]);
  // 接口只在同一个项目里按价格排；按价格看时，项目之间也按各自最低（或最高）价排，排序才看得出效果
  const ordered = useMemo(() => {
    if (sort === 'default') return groups;
    const key = (g: LifeGroup) => g.rows.map((r) => r.price_fen);
    return [...groups].sort((a, b) =>
      sort === 'price_asc' ? Math.min(...key(a)) - Math.min(...key(b)) : Math.max(...key(b)) - Math.max(...key(a)),
    );
  }, [groups, sort]);
  const [menu, setMenu] = useState(false);

  return (
    <SubPage
      title="生活助手"
      back={back}
      overlay={
        open && (
          <LifeSheet
            s={open}
            others={groups.find((g) => g.item === open.item)?.rows.filter((r) => r.id !== open.id) ?? []}
            onPick={setOpen}
            onClose={() => setOpen(null)}
          />
        )
      }
    >
      <div className="dm-lf-trust">
        <ShieldCheck size={20} />
        <span>
          <b>物业备案价，明码标价</b>
          <small>同一个项目几家放在一起，一眼看出谁便宜</small>
        </span>
      </div>
      {(meta.error || list.error) && <div className="dm-banner">没读到服务：{meta.error || list.error}</div>}
      {meta.data && (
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
        <b>{list.data ? `${groups.length} 个项目` : ' '}</b>
        <SortMenu value={sort} open={menu} setOpen={setMenu} onChange={setSort} />
      </div>
      {!list.data && !list.error && <ListSkeleton rows={3} />}
      {list.data && groups.length === 0 && <div className="dm-empty">这一类还没有合作的服务商</div>}
      <div className="dm-lf-list" key={`${category}:${sort}:${list.data ? 1 : 0}`}>
        {ordered.map((g, i) => (
          <LifeCard key={g.item} g={g} i={i} onOpen={setOpen} />
        ))}
      </div>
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

const unitOf = (s: LifeService) => s.unit.replace('元 ', '');

/** 一个服务项目一张卡：只有一个报价就整张卡点开；有几个报价（几家，或同一家几个档位）就列出来比，最便宜的标出来 */
function LifeCard({ g, i, onOpen }: { g: LifeGroup; i: number; onOpen: (s: LifeService) => void }) {
  const rise = { '--i': Math.min(i, 8) } as CSSProperties;
  const { color } = lookOf(g.category);
  const Icon = ITEM_ICON[g.item] ?? lookOf(g.category).icon;
  const head = (
    <span className="dm-lf-ic" style={tone(color)}>
      <Icon size={22} strokeWidth={1.9} />
    </span>
  );

  if (g.rows.length === 1) {
    const s = g.rows[0];
    const tags = [s.minimum, s.includes].filter(Boolean);
    return (
      <button className="dm-lf-card dm-rise" style={rise} onClick={() => onOpen(s)}>
        <div className="dm-lf-h">
          {head}
          <span className="dm-lf-t">
            <b>{g.item}</b>
            <small>{s.provider.name}</small>
          </span>
          <span className="dm-lf-p">
            <b>
              <i>¥</i>
              {yuan(s.price_fen)}
            </b>
            <small>{unitOf(s)}</small>
          </span>
        </div>
        {tags.length > 0 && (
          <div className="dm-lf-tags">
            {tags.map((t) => (
              <i key={t}>{t}</i>
            ))}
          </div>
        )}
      </button>
    );
  }

  const providers = new Set(g.rows.map((s) => s.provider.id)).size;
  const low = Math.min(...g.rows.map((s) => s.price_fen));
  // 几家比价时每行写服务商；同一家几个档位时每行写档位
  const byTier = providers === 1;
  return (
    <div className="dm-lf-card dm-rise" style={rise}>
      <div className="dm-lf-h">
        {head}
        <span className="dm-lf-t">
          <b>{g.item}</b>
          <small>
            {byTier
              ? `${g.rows[0].provider.name} · ${g.rows.length} 个档位`
              : `${providers} 家比价 · 最低 ¥${yuan(low)}`}
          </small>
        </span>
      </div>
      <div className="dm-lf-offers">
        {g.rows.map((s) => (
          <button key={s.id} className="dm-lf-o" onClick={() => onOpen(s)}>
            <span className="dm-lf-t">
              <b>{byTier ? s.tier : s.provider.name}</b>
              <small>{[byTier ? '' : s.tier, s.minimum, s.includes].filter(Boolean).join(' · ') || s.pricing}</small>
            </span>
            {!byTier && s.price_fen === low && <em className="dm-lf-low">最低</em>}
            <span className="dm-lf-p">
              <b>
                <i>¥</i>
                {yuan(s.price_fen)}
              </b>
              <small>{unitOf(s)}</small>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

const minutes = (m: number) => (m >= 60 ? `约 ${+(m / 60).toFixed(1)} 小时` : `约 ${m} 分钟`);

/** 服务详情：价格、谁来做、包含什么；同一项目还有别家（或别的档位）就列在下面，点一下切过去 */
function LifeSheet({
  s,
  others,
  onPick,
  onClose,
}: {
  s: LifeService;
  others: LifeService[];
  onPick: (s: LifeService) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const { color } = lookOf(s.category);
  const Icon = ITEM_ICON[s.item] ?? lookOf(s.category).icon;
  const facts: [string, string][] = [
    ['包含', s.includes],
    ['不含', s.excludes],
    ['起步', s.minimum],
    ['时长', minutes(s.duration_minutes)],
    ['说明', s.note],
  ];
  const sameProvider = others.every((o) => o.provider.id === s.provider.id);
  return (
    <Sheet title={s.item} onClose={onClose} fit>
      <div className="dm-lf-sh" style={tone(color)}>
        <span className="dm-lf-ic">
          <Icon size={24} strokeWidth={1.9} />
        </span>
        <span className="dm-lf-t">
          <b>{s.provider.name}</b>
          <small>{[s.category, s.tier].filter(Boolean).join(' · ')}</small>
        </span>
        <span className="dm-lf-p dm-lf-big">
          <b>
            <i>¥</i>
            {yuan(s.price_fen)}
          </b>
          <small>{unitOf(s)}</small>
        </span>
      </div>
      <dl className="dm-lf-facts">
        {facts
          .filter(([, v]) => v)
          .map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
      </dl>
      {others.length > 0 && (
        <>
          <div className="dm-lf-st">{sameProvider ? '其他档位' : '别家报价'}</div>
          <div className="dm-lf-offers dm-lf-alt">
            {others.map((o) => {
              const diff = o.price_fen - s.price_fen;
              return (
                <button key={o.id} className="dm-lf-o" onClick={() => onPick(o)}>
                  <span className="dm-lf-t">
                    <b>{sameProvider ? o.tier : o.provider.name}</b>
                    <small>{[sameProvider ? '' : o.tier, o.minimum, o.includes].filter(Boolean).join(' · ')}</small>
                  </span>
                  {diff !== 0 && (
                    <em className={diff < 0 ? 'dm-lf-low' : 'dm-lf-more'}>
                      {diff < 0 ? '便宜' : '贵'} ¥{yuan(Math.abs(diff))}
                    </em>
                  )}
                  <span className="dm-lf-p">
                    <b>
                      <i>¥</i>
                      {yuan(o.price_fen)}
                    </b>
                    <small>{unitOf(o)}</small>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <div className="dm-sheet-acts">
        <button
          className="dm-btn dm-btn-lg dm-wide dm-btn-blue"
          onClick={() => toast('演示版：选时段、下单付款在第 3 周做（B3-39、B3-40）')}
        >
          预约上门
        </button>
      </div>
    </Sheet>
  );
}

/* ---------------- 快递驿站 ---------------- */

export function Parcels({ back }: { back: () => void }) {
  const { data, error } = useLoad(demoApi.parcels);
  const waiting = (data?.items ?? []).filter((p) => p.status === 'waiting');
  const picked = (data?.items ?? []).filter((p) => p.status !== 'waiting');
  return (
    <SubPage title="快递驿站" back={back}>
      <p className="dm-lead">驿站入库时按手机尾号认出是你家的件，取件码在这里，到驿站报码就能取。</p>
      {error && <div className="dm-banner">没读到快递：{error}</div>}
      {!data && !error && <ListSkeleton rows={2} />}
      {data && (
        <div className="dm-sec">
          <b>待取</b>
          <span>{waiting.length} 件</span>
        </div>
      )}
      {data && waiting.length === 0 && <div className="dm-empty">没有待取的快递，到了会提醒你</div>}
      <div className="dm-cards">
        {waiting.map((p) => (
          <ParcelCard key={p.id} p={p} />
        ))}
      </div>
      {picked.length > 0 && (
        <>
          <div className="dm-sec">
            <b>最近取走的</b>
            <span>近 7 天</span>
          </div>
          <div className="dm-group">
            {picked.map((p) => (
              <div key={p.id} className="dm-row">
                <span className="dm-tile dm-c" style={tone(TONE.gray)}>
                  <Package size={18} />
                </span>
                <span className="dm-tx">
                  <b>
                    {p.carrier} · 尾号 {p.tracking_tail}
                  </b>
                  <small>{shortTime(p.out_at)} 取走</small>
                </span>
                <span className="dm-rv">{p.pickup_code}</span>
              </div>
            ))}
          </div>
        </>
      )}
    </SubPage>
  );
}

function ParcelCard({ p }: { p: DemoParcel }) {
  return (
    <div className="dm-pcode">
      <div className="dm-pcode-h">
        <span className="dm-tile dm-c" style={tone(TONE.brown)}>
          <Package size={18} />
        </span>
        <span className="dm-tx">
          <b>
            {p.carrier} · 尾号 {p.tracking_tail}
          </b>
          <small>{shortTime(p.in_at)} 到驿站</small>
        </span>
      </div>
      <small className="dm-pcode-l">取件码</small>
      <div className="dm-pcode-n">{p.pickup_code}</div>
    </div>
  );
}
