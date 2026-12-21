import {
  Activity,
  BookOpen,
  Briefcase,
  Building2,
  CalendarCheck2,
  Camera,
  FileHeart,
  FileText,
  HeartPulse,
  Home,
  Image,
  Landmark,
  LayoutGrid,
  Megaphone,
  MessageSquareWarning,
  Mic,
  Palette,
  PenLine,
  Pill,
  ReceiptText,
  Scale,
  Search,
  ShoppingBag,
  Sparkles,
  Stethoscope,
  Utensils,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { type ComponentType, useMemo, useState } from 'react';
import { IosSheet } from '../components';
import type { DemoService } from './ui';
import './services-pocket.css';

type IconComp = ComponentType<{ size?: number; strokeWidth?: number; 'aria-hidden'?: boolean }>;

const SERVICE_ICON_MAP: Record<string, { icon: IconComp; bg: string; fg: string }> = {
  'family-plan': { icon: CalendarCheck2, bg: '#FEF3C7', fg: '#B45309' },
  album: { icon: Image, bg: '#FCE7F3', fg: '#BE185D' },
  memoir: { icon: BookOpen, bg: '#EDE9FE', fg: '#6D28D9' },
  drawing: { icon: Palette, bg: '#DBEAFE', fg: '#1D4ED8' },
  idphoto: { icon: Camera, bg: '#E0E7FF', fg: '#4338CA' },
  tickets: { icon: Wrench, bg: '#DBEAFE', fg: '#1D4ED8' },
  repair: { icon: Wrench, bg: '#DBEAFE', fg: '#1D4ED8' },
  complaints: { icon: MessageSquareWarning, bg: '#FFE4E6', fg: '#BE123C' },
  bills: { icon: ReceiptText, bg: '#DCFCE7', fg: '#15803D' },
  notices: { icon: Megaphone, bg: '#FEF3C7', fg: '#B45309' },
  'gov-notices': { icon: Megaphone, bg: '#FEF3C7', fg: '#B45309' },
  select: { icon: ShoppingBag, bg: '#DCFCE7', fg: '#047857' },
  ledger: { icon: Wallet, bg: '#FEF3C7', fg: '#B45309' },
  recipes: { icon: Utensils, bg: '#FFE4E6', fg: '#BE123C' },
  legal: { icon: Scale, bg: '#EDE9FE', fg: '#6D28D9' },
  policy: { icon: Landmark, bg: '#E0E7FF', fg: '#4338CA' },
  health: { icon: Stethoscope, bg: '#DBEAFE', fg: '#1D4ED8' },
  'health-archive': { icon: FileHeart, bg: '#FCE7F3', fg: '#BE185D' },
  'health-records': { icon: FileHeart, bg: '#FCE7F3', fg: '#BE185D' },
  medication: { icon: Pill, bg: '#FFE4E6', fg: '#BE123C' },
  chronic: { icon: Activity, bg: '#DCFCE7', fg: '#15803D' },
  report: { icon: FileText, bg: '#E0E7FF', fg: '#4338CA' },
  'learning-plan': { icon: CalendarCheck2, bg: '#EDE9FE', fg: '#6D28D9' },
  study: { icon: BookOpen, bg: '#DBEAFE', fg: '#1D4ED8' },
  essay: { icon: PenLine, bg: '#FEF3C7', fg: '#B45309' },
  speaking: { icon: Mic, bg: '#DCFCE7', fg: '#15803D' },
  writing: { icon: Briefcase, bg: '#DCFCE7', fg: '#285844' },
  assistant: { icon: Briefcase, bg: '#DCFCE7', fg: '#285844' },
};

function ServiceVectorIcon({ service, size = 20 }: { service: DemoService; size?: number }) {
  const entry = SERVICE_ICON_MAP[service.key] ?? { icon: Sparkles, bg: '#F1F5F9', fg: '#334155' };
  const Icon = entry.icon;
  return (
    <span className="fp-sv-ic" style={{ background: entry.bg, color: entry.fg }} aria-hidden="true">
      <Icon size={size} strokeWidth={2} />
    </span>
  );
}

export interface ServiceGroup {
  name: string;
  items: DemoService[];
}

const POPULAR_KEYS = new Set(['family-plan', 'repair', 'tickets', 'bills', 'ledger', 'chronic', 'health']);

export function ServicesPocketView({
  groups,
  workItem,
  preparing,
  onOpen,
  onOpenWork,
}: {
  groups: ServiceGroup[];
  workItem?: DemoService;
  preparing: string | null;
  onOpen: (service: DemoService) => void;
  onOpenWork?: () => void;
}) {
  const [filter, setFilter] = useState<'all' | 'popular' | 'flat'>('all');
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [openPocket, setOpenPocket] = useState<ServiceGroup | null>(null);

  const allServices = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const totalCount = allServices.length + (workItem ? 1 : 0);

  const q = query.trim().toLowerCase();
  const matched = useMemo(() => {
    if (!q) return [];
    const list = workItem ? [...allServices, workItem] : allServices;
    return list.filter((s) => s.name.toLowerCase().includes(q) || s.key.toLowerCase().includes(q));
  }, [allServices, workItem, q]);

  const popularServices = useMemo(() => allServices.filter((s) => POPULAR_KEYS.has(s.key)), [allServices]);

  // 1 (Hero: 家庭) + 2x2 (物业 / 生活 / 养老 / 教育)
  const heroGroup = groups[0];
  const gridGroups = groups.slice(1);

  return (
    <>
      {/* Header */}
      <header className="fp-hd">
        <h1 className="fp-title">服务</h1>
        <div className="fp-hd-acts">
          <button
            type="button"
            className={`fp-ic-btn${searchOpen ? ' is-on' : ''}`}
            aria-label="搜索服务"
            onClick={() => {
              setSearchOpen((v) => !v);
              if (searchOpen) setQuery('');
            }}
          >
            <Search size={16} strokeWidth={2.1} />
          </button>
          <button
            type="button"
            className={`fp-ic-btn${filter === 'flat' ? ' is-on' : ''}`}
            aria-label={filter === 'flat' ? '切换磨砂插袋视图' : '切换全部平铺视图'}
            onClick={() => setFilter((f) => (f === 'flat' ? 'all' : 'flat'))}
          >
            <LayoutGrid size={16} strokeWidth={2.1} />
          </button>
        </div>
      </header>

      {searchOpen && (
        <div className="fp-search-bar">
          <Search size={16} strokeWidth={2.1} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索服务名称，如：缴费、报修、慢病…"
            aria-label="搜索服务"
          />
          {query && (
            <button type="button" className="fp-search-clear" aria-label="清空" onClick={() => setQuery('')}>
              <X size={13} strokeWidth={2.4} />
            </button>
          )}
        </div>
      )}

      {/* Filter Chips */}
      <div className="fp-pill-row" role="tablist" aria-label="服务视图">
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          className={`fp-chip${filter === 'all' ? ' is-on' : ''}`}
          onClick={() => setFilter('all')}
        >
          全部 {totalCount}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'popular'}
          className={`fp-chip${filter === 'popular' ? ' is-on' : ''}`}
          onClick={() => setFilter('popular')}
        >
          常用
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'flat'}
          className={`fp-chip${filter === 'flat' ? ' is-on' : ''}`}
          onClick={() => setFilter('flat')}
        >
          平铺一览
        </button>
      </div>

      {q ? (
        matched.length === 0 ? (
          <div className="fp-empty-search">没有找到包含「{query}」的服务</div>
        ) : (
          <section className="fp-card">
            <div className="fp-card-head">
              <h3>搜索结果</h3>
              <small>{matched.length} 项</small>
            </div>
            <div className="fp-sv-grid">
              {matched.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className="fp-sv-item"
                  aria-busy={preparing === s.to || undefined}
                  onClick={() => (workItem && s.key === workItem.key && onOpenWork ? onOpenWork() : onOpen(s))}
                >
                  <ServiceVectorIcon service={s} />
                  <span>{s.name}</span>
                </button>
              ))}
            </div>
          </section>
        )
      ) : filter === 'popular' ? (
        <section className="fp-card">
          <div className="fp-card-head">
            <h3>高频常用服务</h3>
            <small>{popularServices.length} 项</small>
          </div>
          <div className="fp-sv-grid">
            {popularServices.map((s) => (
              <button
                key={s.key}
                type="button"
                className="fp-sv-item"
                aria-busy={preparing === s.to || undefined}
                onClick={() => onOpen(s)}
              >
                <ServiceVectorIcon service={s} />
                <span>{s.name}</span>
              </button>
            ))}
          </div>
        </section>
      ) : filter === 'flat' ? (
        <>
          {groups.map((g) => (
            <section key={g.name} className="fp-card">
              <div className="fp-card-head">
                <h3>{g.name}</h3>
                <small>{g.items.length} 项</small>
              </div>
              <div className="fp-sv-grid">
                {g.items.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    className="fp-sv-item"
                    aria-busy={preparing === s.to || undefined}
                    onClick={() => onOpen(s)}
                  >
                    <ServiceVectorIcon service={s} />
                    <span>{s.name}</span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          {workItem && onOpenWork && (
            <section className="fp-card">
              <div className="fp-card-head">
                <h3>效率办公</h3>
                <small>1 项</small>
              </div>
              <div className="fp-sv-grid">
                <button
                  type="button"
                  className="fp-sv-item"
                  aria-busy={preparing === workItem.to || undefined}
                  onClick={onOpenWork}
                >
                  <ServiceVectorIcon service={workItem} />
                  <span>{workItem.name}</span>
                </button>
              </div>
            </section>
          )}
        </>
      ) : (
        /* ==================== 1 + 2 + 2 三层磨砂亚克力收纳插袋 ==================== */
        <>
          {/* Hero 3-Layer Frosted Pocket: 家庭 */}
          {heroGroup && (
            <button
              type="button"
              className="fp-p3-hero-btn"
              aria-label={`打开${heroGroup.name}分类（${heroGroup.items.length}项服务）`}
              onClick={() => setOpenPocket(heroGroup)}
            >
              <div
                className="fp-p3-back"
                style={{
                  background: 'linear-gradient(180deg, rgba(239,220,164,0.72) 0%, rgba(255,254,252,0.5) 100%)',
                }}
              />
              {/* 探出袋口的三张层次纸签 */}
              <div className="fp-p3-card" style={{ left: 12, top: 10, width: 124, height: 74 }}>
                <img src="https://cdn.screenbench.dev/style-assets/paper/architecture.png" alt="" />
              </div>
              <div
                className="fp-p3-card"
                style={{
                  left: 142,
                  top: 12,
                  width: 64,
                  height: 78,
                  background: '#FFFAEB',
                  transform: 'rotate(7deg)',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'center',
                  paddingTop: 11,
                  fontSize: 24,
                  fontWeight: 500,
                  color: '#191B21',
                }}
              >
                家
              </div>
              <div
                className="fp-p3-card"
                style={{
                  right: 14,
                  top: 10,
                  width: 102,
                  height: 82,
                  background: '#FFFDF5',
                  transform: 'rotate(7deg)',
                  padding: '10px 11px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(3, 1fr)',
                  gap: 5,
                  alignItems: 'start',
                }}
              >
                <div style={{ height: 34, borderRadius: 3, background: '#F4D676' }} />
                <div style={{ height: 34, borderRadius: 3, background: '#FBE4A6' }} />
                <div style={{ height: 34, borderRadius: 3, background: '#D8D1B6' }} />
              </div>

              {/* 半透明磨砂亚克力前片 */}
              <div
                className="fp-p3-front fp-p3-hero-front"
                style={{
                  background: 'linear-gradient(180deg, rgba(255,254,247,0.52) 0%, rgba(239,220,164,0.78) 100%)',
                }}
              >
                <div className="fp-p3-hero-title">
                  <span className="fp-p3-hero-dot" aria-hidden="true">
                    <Sparkles size={9} strokeWidth={2.5} />
                  </span>
                  <b>{heroGroup.name}服务</b>
                </div>
                <div className="fp-p3-hero-sub">{heroGroup.items.length} 项服务 · 规划 · 相册 · 回忆</div>
              </div>

              {/* 3px 白边模切贴纸徽章 */}
              <span
                className="fp-p3-stk"
                style={{
                  right: 14,
                  bottom: 10,
                  background: '#FBE9B7',
                  color: '#8A5A00',
                  transform: 'rotate(-5deg)',
                }}
                aria-hidden="true"
              >
                <Home size={15} strokeWidth={2.2} />
              </span>
            </button>
          )}

          {/* 2x2 Grid of 3-Layer Frosted Pockets: 物业 / 生活 / 养老 / 教育 */}
          <section className="fp-p3-grid" aria-label="服务分类收纳匣">
            {gridGroups.map((g, idx) => {
              const variant = idx % 4;
              return (
                <button
                  key={g.name}
                  type="button"
                  className="fp-p3-mini-btn"
                  aria-label={`打开${g.name}分类（${g.items.length}项服务）`}
                  onClick={() => setOpenPocket(g)}
                >
                  <div className="fp-p3-mini">
                    {variant === 0 && (
                      <>
                        {/* 物业 · 冰蓝磨砂袋 */}
                        <div
                          className="fp-p3-back"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(207,221,242,0.74) 0%, rgba(255,254,252,0.5) 100%)',
                          }}
                        />
                        <div
                          className="fp-p3-card"
                          style={{
                            left: 6,
                            top: 2,
                            width: 102,
                            height: 76,
                            background: '#FFFFFF',
                            transform: 'rotate(-6deg)',
                            padding: '9px 9px',
                            fontSize: 9,
                            lineHeight: 1.4,
                            color: '#4B5563',
                            fontWeight: 600,
                          }}
                        >
                          报修 · 缴费
                          <br />
                          <span style={{ color: '#94A3B8', fontWeight: 500 }}>水电 · 公告</span>
                        </div>
                        <div
                          className="fp-p3-card"
                          style={{
                            right: 10,
                            top: 22,
                            width: 66,
                            height: 60,
                            background: '#E4ECFF',
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'center',
                            paddingTop: 12,
                          }}
                        >
                          <div
                            style={{
                              width: 28,
                              height: 14,
                              borderRadius: 7,
                              background: '#8DABFC',
                              padding: 1.5,
                              display: 'flex',
                              justifyContent: 'flex-end',
                            }}
                          >
                            <div style={{ width: 11, height: 11, borderRadius: '50%', background: '#FFFFFF' }} />
                          </div>
                        </div>
                        <div
                          className="fp-p3-front"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(255,254,247,0.5) 0%, rgba(207,221,242,0.78) 100%)',
                          }}
                        />
                        <span
                          className="fp-p3-stk"
                          style={{ background: '#DBEAFE', color: '#1D4ED8', transform: 'rotate(6deg)' }}
                          aria-hidden="true"
                        >
                          <Building2 size={15} strokeWidth={2.2} />
                        </span>
                      </>
                    )}

                    {variant === 1 && (
                      <>
                        {/* 生活 · 柔粉磨砂袋 */}
                        <div
                          className="fp-p3-back"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(240,216,209,0.74) 0%, rgba(255,254,252,0.5) 100%)',
                          }}
                        />
                        <div className="fp-p3-card" style={{ left: 6, top: 2, width: 70, height: 78 }}>
                          <img src="https://cdn.screenbench.dev/style-assets/paper/blossom.png" alt="" />
                        </div>
                        <div className="fp-p3-card" style={{ right: 10, top: 10, width: 64, height: 74 }}>
                          <img src="https://cdn.screenbench.dev/style-assets/paper/bookstore.png" alt="" />
                        </div>
                        <div
                          className="fp-p3-front"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(255,254,247,0.5) 0%, rgba(240,216,209,0.78) 100%)',
                          }}
                        />
                        <span
                          className="fp-p3-stk"
                          style={{ background: '#FCE7F3', color: '#BE185D', transform: 'rotate(6deg)' }}
                          aria-hidden="true"
                        >
                          <Utensils size={15} strokeWidth={2.2} />
                        </span>
                      </>
                    )}

                    {variant === 2 && (
                      <>
                        {/* 养老 · 暖沙磨砂袋 */}
                        <div
                          className="fp-p3-back"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(239,218,158,0.74) 0%, rgba(255,254,252,0.5) 100%)',
                          }}
                        />
                        <div
                          className="fp-p3-card"
                          style={{
                            left: 10,
                            top: 0,
                            width: 118,
                            height: 82,
                            background: '#F6EAD3',
                            transform: 'rotate(-5deg)',
                            padding: '10px 10px',
                          }}
                        >
                          <div style={{ fontSize: 13, fontWeight: 700, lineHeight: 1.25, color: '#191B21' }}>
                            健康守护
                            <br />
                            用药 · 慢病
                          </div>
                          <div style={{ fontSize: 8.5, color: '#5A5346', marginTop: 3 }}>档案随身</div>
                        </div>
                        <div
                          className="fp-p3-front"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(255,254,247,0.5) 0%, rgba(239,218,158,0.78) 100%)',
                          }}
                        />
                        <span
                          className="fp-p3-stk"
                          style={{ background: '#DCFCE7', color: '#15803D', transform: 'rotate(6deg)' }}
                          aria-hidden="true"
                        >
                          <HeartPulse size={15} strokeWidth={2.2} />
                        </span>
                      </>
                    )}

                    {variant === 3 && (
                      <>
                        {/* 教育 · 薰衣草银磨砂袋 */}
                        <div
                          className="fp-p3-back"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(222,218,231,0.74) 0%, rgba(255,254,252,0.5) 100%)',
                          }}
                        />
                        <div
                          className="fp-p3-card"
                          style={{
                            left: 12,
                            top: 2,
                            width: 64,
                            height: 80,
                            background: '#F9F7FB',
                            transform: 'rotate(-5deg)',
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'center',
                            paddingTop: 10,
                            fontSize: 27,
                            fontWeight: 400,
                            color: '#191B21',
                          }}
                        >
                          Aa
                        </div>
                        <div
                          className="fp-p3-card"
                          style={{
                            right: 12,
                            top: 12,
                            width: 64,
                            height: 76,
                            background: '#FBFAFE',
                            transform: 'rotate(6deg)',
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'center',
                            paddingTop: 10,
                            fontSize: 23,
                            fontFamily: 'Georgia, serif',
                            color: '#191B21',
                          }}
                        >
                          学
                        </div>
                        <div
                          className="fp-p3-front"
                          style={{
                            background:
                              'linear-gradient(180deg, rgba(255,254,247,0.5) 0%, rgba(222,218,231,0.78) 100%)',
                          }}
                        />
                        <span
                          className="fp-p3-stk"
                          style={{ background: '#EDE9FE', color: '#6D28D9', transform: 'rotate(-4deg)' }}
                          aria-hidden="true"
                        >
                          <BookOpen size={15} strokeWidth={2.2} />
                        </span>
                      </>
                    )}
                  </div>
                  <div className="fp-p3-label">
                    <span>{g.name}</span>
                    <span className="fp-p3-cnt">{g.items.length}</span>
                  </div>
                </button>
              );
            })}
          </section>

          {workItem && onOpenWork && (
            <button
              type="button"
              className="fp-p3-hero-btn"
              aria-label={`进入${workItem.name}`}
              aria-busy={preparing === workItem.to || undefined}
              onClick={onOpenWork}
            >
              <div
                className="fp-p3-back"
                style={{
                  background: 'linear-gradient(180deg, rgba(196,228,214,0.78) 0%, rgba(255,254,252,0.5) 100%)',
                }}
              />
              {/* 探出袋口的三张办公文档纸签 */}
              <div
                className="fp-p3-card"
                style={{
                  left: 12,
                  top: 10,
                  width: 120,
                  height: 76,
                  background: '#FFFFFF',
                  transform: 'rotate(-4deg)',
                  padding: '9px 10px',
                  fontSize: 9.5,
                  lineHeight: 1.45,
                  color: '#285844',
                  fontWeight: 600,
                }}
              >
                会议纪要 · 周报
                <br />
                <span style={{ color: '#7D9B8E', fontWeight: 500 }}>一键润色与排版</span>
              </div>
              <div
                className="fp-p3-card"
                style={{
                  left: 140,
                  top: 12,
                  width: 68,
                  height: 78,
                  background: '#F4FBF7',
                  transform: 'rotate(5deg)',
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'center',
                  paddingTop: 11,
                  fontSize: 22,
                  fontWeight: 500,
                  color: '#191B21',
                }}
              >
                文
              </div>
              <div
                className="fp-p3-card"
                style={{
                  right: 14,
                  top: 10,
                  width: 104,
                  height: 82,
                  background: '#FBFEFC',
                  transform: 'rotate(6deg)',
                  padding: '10px 11px',
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, 1fr)',
                  gap: 5,
                  alignItems: 'start',
                }}
              >
                <div style={{ height: 18, borderRadius: 4, background: '#CBE8D8' }} />
                <div style={{ height: 18, borderRadius: 4, background: '#E2F3EA' }} />
                <div style={{ height: 18, borderRadius: 4, background: '#D6E2F5' }} />
                <div style={{ height: 18, borderRadius: 4, background: '#F4E8C6' }} />
              </div>

              {/* 半透明磨砂亚克力前片 */}
              <div
                className="fp-p3-front fp-p3-hero-front"
                style={{
                  background: 'linear-gradient(180deg, rgba(255,254,247,0.52) 0%, rgba(196,228,214,0.8) 100%)',
                }}
              >
                <div className="fp-p3-hero-title">
                  <span className="fp-p3-hero-dot" style={{ background: '#3C9E7A' }} aria-hidden="true">
                    <Briefcase size={9} strokeWidth={2.5} />
                  </span>
                  <b>{workItem.name}</b>
                </div>
                <div className="fp-p3-hero-sub">效率写作 · 会议纪要 · 社区办公辅助</div>
              </div>

              {/* 3px 白边模切贴纸徽章 */}
              <span
                className="fp-p3-stk"
                style={{
                  right: 14,
                  bottom: 10,
                  background: '#CBE8D8',
                  color: '#285844',
                  transform: 'rotate(5deg)',
                }}
                aria-hidden="true"
              >
                <Briefcase size={15} strokeWidth={2.2} />
              </span>
            </button>
          )}
        </>
      )}

      {/* 打开磨砂插袋后展示该分类下的全部服务 */}
      {openPocket && (
        <IosSheet
          title={`${openPocket.name}服务`}
          subtitle={`共 ${openPocket.items.length} 项，点击直接进入`}
          onClose={() => setOpenPocket(null)}
        >
          <div className="fp-sheet-list">
            {openPocket.items.map((service) => (
              <button
                key={service.key}
                type="button"
                className="fp-sheet-tile"
                aria-busy={service.live && preparing === service.to ? true : undefined}
                onClick={() => {
                  setOpenPocket(null);
                  onOpen(service);
                }}
              >
                <ServiceVectorIcon service={service} size={19} />
                <b>{service.name}</b>
              </button>
            ))}
          </div>
        </IosSheet>
      )}
    </>
  );
}
