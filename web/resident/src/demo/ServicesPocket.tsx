import {
  Activity,
  BookOpen,
  Briefcase,
  CalendarCheck2,
  Camera,
  FileHeart,
  FileText,
  Heart,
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
import { type ComponentType, useEffect, useMemo, useState } from 'react';
import { AppleChipGroup, IosSheet } from '../components';
import { prepareServiceRoute } from './serviceNavigation';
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
  writing: { icon: PenLine, bg: '#DCFCE7', fg: '#15803D' },
  'work-schedule': { icon: CalendarCheck2, bg: '#E0E7FF', fg: '#4338CA' },
  'work-notes': { icon: FileText, bg: '#DBEAFE', fg: '#1D4ED8' },
  'work-vault': { icon: Briefcase, bg: '#FEF3C7', fg: '#B45309' },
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

interface EnvelopeTheme {
  code?: string;
  heart?: boolean;
  script: string;
  titleSuffix: string;
  photos: [string, string, string];
  stamp: string;
  tints: [string, string, string];
  stampTilt: number;
}

const ENVELOPE_THEMES: Record<string, EnvelopeTheme> = {
  家庭: {
    code: 'HOME',
    script: '规划 · 相册',
    titleSuffix: '服务',
    photos: [
      'https://images.unsplash.com/photo-1511895426328-dc8714191300?auto=format&fit=crop&w=320&q=80',
      'https://cdn.screenbench.dev/style-assets/paper/architecture.png',
      'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=320&q=80',
    ],
    stamp: 'https://cdn.screenbench.dev/style-assets/paper/architecture.png',
    tints: ['#dbeafe', '#fef3c7', '#e0e7ff'],
    stampTilt: -9,
  },
  物业: {
    code: 'PROP',
    script: '报修 · 缴费',
    titleSuffix: '服务',
    photos: [
      'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=320&q=80',
      'https://images.unsplash.com/photo-1545324418-cc1a3fa10c00?auto=format&fit=crop&w=320&q=80',
      'https://images.unsplash.com/photo-1502005229762-cf1b2da7c5d6?auto=format&fit=crop&w=320&q=80',
    ],
    stamp: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=240&q=80',
    tints: ['#dbeafe', '#e2e8f0', '#fde68a'],
    stampTilt: -7,
  },
  生活: {
    code: 'LIFE',
    script: '菜谱 · 优选',
    titleSuffix: '服务',
    photos: [
      'https://cdn.screenbench.dev/style-assets/paper/blossom.png',
      'https://images.unsplash.com/photo-1490818387583-1baba5e638af?auto=format&fit=crop&w=320&q=80',
      'https://cdn.screenbench.dev/style-assets/paper/bookstore.png',
    ],
    stamp: 'https://cdn.screenbench.dev/style-assets/paper/blossom.png',
    tints: ['#fce7f3', '#ffedd5', '#fef3c7'],
    stampTilt: -10,
  },
  养老: {
    heart: true,
    script: '用药 · 慢病',
    titleSuffix: '守护',
    photos: [
      'https://images.unsplash.com/photo-1506126613408-eca07ce68773?auto=format&fit=crop&w=320&q=80',
      'https://images.unsplash.com/photo-1544367567-0f2fcb009e0b?auto=format&fit=crop&w=320&q=80',
      'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=320&q=80',
    ],
    stamp: 'https://images.unsplash.com/photo-1506126613408-eca07ce68773?auto=format&fit=crop&w=240&q=80',
    tints: ['#dcfce7', '#e0f2fe', '#fef9c3'],
    stampTilt: -8,
  },
  教育: {
    code: 'EDU',
    script: '作业 · 规划',
    titleSuffix: '成长',
    photos: [
      'https://cdn.screenbench.dev/style-assets/paper/bookstore.png',
      'https://images.unsplash.com/photo-1456513080510-7bf3a84b82f8?auto=format&fit=crop&w=320&q=80',
      'https://images.unsplash.com/photo-1503676260728-1c00da094a0b?auto=format&fit=crop&w=320&q=80',
    ],
    stamp: 'https://cdn.screenbench.dev/style-assets/paper/bookstore.png',
    tints: ['#ede9fe', '#dbeafe', '#fae8ff'],
    stampTilt: -9,
  },
  工作助手: {
    code: 'WORK',
    script: '日程 · 写作 · 纪要',
    titleSuffix: '',
    photos: [
      'https://images.unsplash.com/photo-1497366216548-37526070297c?auto=format&fit=crop&w=320&q=80',
      'https://cdn.screenbench.dev/style-assets/paper/warm-cream.png',
      'https://images.unsplash.com/photo-1499750310107-5fef28a66643?auto=format&fit=crop&w=320&q=80',
    ],
    stamp: 'https://images.unsplash.com/photo-1499750310107-5fef28a66643?auto=format&fit=crop&w=240&q=80',
    tints: ['#dcfce7', '#f1f5f9', '#e0e7ff'],
    stampTilt: -7,
  },
};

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

  // 打开任意服务口袋瞬间静默预加载该分类下全部服务分包，点进服务几乎 0ms 告别骨架屏
  useEffect(() => {
    if (!openPocket) return;
    for (const item of openPocket.items) {
      if (item.live && item.to) void prepareServiceRoute(item.to);
    }
  }, [openPocket]);

  const allServices = useMemo(() => groups.flatMap((g) => g.items), [groups]);
  const totalCount = allServices.length + (workItem ? 1 : 0);

  const q = query.trim().toLowerCase();
  const matched = useMemo(() => {
    if (!q) return [];
    const list = workItem ? [...allServices, workItem] : allServices;
    return list.filter((s) => s.name.toLowerCase().includes(q) || s.key.toLowerCase().includes(q));
  }, [allServices, workItem, q]);

  const popularServices = useMemo(() => allServices.filter((s) => POPULAR_KEYS.has(s.key)), [allServices]);

  const envelopeCards = useMemo(() => {
    const cards: Array<{
      key: string;
      title: string;
      count: number;
      theme: EnvelopeTheme;
      onClick: () => void;
    }> = groups.map((g) => {
      const theme = ENVELOPE_THEMES[g.name] ?? ENVELOPE_THEMES.家庭;
      return {
        key: g.name,
        title: `${g.name}${theme.titleSuffix}`,
        count: g.items.length,
        theme,
        onClick: () => setOpenPocket(g),
      };
    });
    if (workItem && onOpenWork) {
      cards.push({
        key: 'work-assistant',
        title: workItem.name,
        count: 1,
        theme: ENVELOPE_THEMES.工作助手,
        onClick: onOpenWork,
      });
    }
    return cards;
  }, [groups, workItem, onOpenWork]);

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
            aria-label={filter === 'flat' ? '切换信封插袋视图' : '切换全部平铺视图'}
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
      <AppleChipGroup
        className="fp-pill-row"
        variant="chips"
        layout="scroll"
        ariaLabel="服务视图"
        value={filter}
        onChange={setFilter}
        options={[
          { value: 'all', label: '全部', badge: totalCount },
          { value: 'popular', label: '常用' },
          { value: 'flat', label: '平铺一览' },
        ]}
      />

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
                  onPointerDown={() => s.to && void prepareServiceRoute(s.to)}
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
        /* ==================== 1:1 复刻白瓷信封相册插袋（扇形探出照片 + 锯齿邮票） ==================== */
        <section className="fp-env-grid" aria-label="服务分类信封插袋">
          {envelopeCards.map((card) => (
            <button
              key={card.key}
              type="button"
              className="fp-env-item"
              aria-label={`打开${card.title}（${card.count}项服务）`}
              onClick={card.onClick}
            >
              <div className="fp-env-pocket">
                <div className="fp-env-back" aria-hidden="true" />

                {/* 探出信封口的三张扇形照片卡（悬停/按下时弹性上浮展开） */}
                <div className="fp-env-fan" aria-hidden="true">
                  <span className="fp-env-photo p1" style={{ background: card.theme.tints[0] }}>
                    <img src={card.theme.photos[0]} alt="" loading="lazy" />
                  </span>
                  <span className="fp-env-photo p2" style={{ background: card.theme.tints[1] }}>
                    <img src={card.theme.photos[1]} alt="" loading="lazy" />
                  </span>
                  <span className="fp-env-photo p3" style={{ background: card.theme.tints[2] }}>
                    <img src={card.theme.photos[2]} alt="" loading="lazy" />
                  </span>
                </div>

                {/* 纯白触感信封前袋面 */}
                <div className="fp-env-front">
                  <div className="fp-env-code">
                    {card.theme.heart ? <Heart size={16} strokeWidth={2.2} aria-hidden="true" /> : card.theme.code}
                  </div>
                  <div className="fp-env-script">{card.theme.script}</div>
                </div>

                {/* 右侧倾斜锯齿边邮票贴纸 */}
                <div
                  className="fp-env-stamp"
                  style={{ transform: `rotate(${card.theme.stampTilt}deg)` }}
                  aria-hidden="true"
                >
                  <div className="fp-env-stamp-inner">
                    <img src={card.theme.stamp} alt="" loading="lazy" />
                  </div>
                </div>
              </div>

              <div className="fp-env-caption">
                <b className="fp-env-title">{card.title}</b>
                <span className="fp-env-count">{card.count} 项服务</span>
              </div>
            </button>
          ))}
        </section>
      )}

      {/* 打开信封插袋后展示该分类下的全部服务 */}
      {openPocket && (
        <IosSheet
          title={openPocket.name.endsWith('助手') ? openPocket.name : `${openPocket.name}服务`}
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
                onPointerDown={() => service.live && service.to && void prepareServiceRoute(service.to)}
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
