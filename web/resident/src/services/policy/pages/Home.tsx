import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { BillsGlassMenu, type BillsMenuItem } from '../../bills/BillsUi';
import { BASE, type Brief, getAll, getRecommend } from '../api';
import { PolicyCard, rise } from '../parts';
import '../policy-insights.css';

const ALL = '全部';
const SK_KEYS = ['s1', 's2', 's3'] as const;

type PlaybookId = 'eligible' | 'missing';

interface SheetRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/**
 * 政务大厅：1:1 复刻 Apple Insights 双卡全屏共享元素展开（FLIP 60fps 弹簧 + 下滑缩回）
 * - 左蓝卡「可领补贴」：已符合 + 可能符合
 * - 右橙卡「待补信息」：缺信息政策（展开内置一键「去授权补充」）
 * - 下方：苹果横向分类胶囊 + 全部政策半透明玻璃卡片列表
 */
export default function Home({ title = '政务大厅' }: { title?: string }) {
  const navigate = useNavigate();
  const [refreshTick, setRefreshTick] = useState(0);
  const [topic, setTopic] = useState(ALL);
  const [sheetTopic, setSheetTopic] = useState(ALL);

  // 共享元素展开状态
  const [activeBook, setActiveBook] = useState<PlaybookId | null>(null);
  const [originRect, setOriginRect] = useState<SheetRect | null>(null);
  const [sheetPhase, setSheetPhase] = useState<'closed' | 'from' | 'open' | 'closing'>('closed');
  const [dragY, setDragY] = useState(0);

  const blueRef = useRef<HTMLButtonElement>(null);
  const orangeRef = useRef<HTMLButtonElement>(null);
  const sheetScrollRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ startY: number; dragging: boolean } | null>(null);
  const closeTimerRef = useRef<number>(0);

  const [rec, reloadRec, recError] = useLoad(getRecommend, [refreshTick]);
  const [allData, reloadAll, allError] = useLoad(() => getAll(), [refreshTick]);

  const eligibleList = useMemo<Brief[]>(() => {
    if (!rec) return [];
    return [...rec.groups.符合, ...rec.groups.可能符合];
  }, [rec]);

  const missingList = useMemo<Brief[]>(() => {
    if (!rec) return [];
    return [...rec.groups.缺信息, ...rec.groups.请自己确认];
  }, [rec]);

  const allItems = useMemo<Brief[]>(() => allData?.items ?? [], [allData]);
  const topics = useMemo(() => {
    const raw = allData?.topics ?? [];
    return [ALL, ...raw.filter((t) => t && t !== ALL)];
  }, [allData]);

  const filteredAll = useMemo(
    () => (topic === ALL ? allItems : allItems.filter((p) => p.topic === topic)),
    [allItems, topic],
  );

  const menuItems: BillsMenuItem[] = [
    {
      key: 'consent',
      label: '授权管理',
      icon: <ShieldCheck size={16} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/consent`),
    },
    {
      key: 'apply',
      label: '我的申请',
      icon: <ClipboardList size={16} strokeWidth={2} />,
      onClick: () => navigate(`${BASE}/apply`),
    },
    {
      key: 'refresh',
      label: '刷新匹配',
      icon: <RefreshCw size={16} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => setRefreshTick((n) => n + 1),
    },
  ];

  const reducedMotion =
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const measureCard = useCallback((id: PlaybookId): SheetRect | null => {
    const el = id === 'eligible' ? blueRef.current : orangeRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }, []);

  const openPlaybook = useCallback(
    (id: PlaybookId) => {
      if (closeTimerRef.current) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = 0;
      }
      const rect = measureCard(id);
      setActiveBook(id);
      setOriginRect(rect);
      setSheetTopic(ALL);
      setDragY(0);
      if (reducedMotion || !rect) {
        setSheetPhase('open');
        return;
      }
      setSheetPhase('from');
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          setSheetPhase('open');
        });
      });
    },
    [measureCard, reducedMotion],
  );

  const closePlaybook = useCallback(() => {
    if (!activeBook) return;
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = 0;
    }
    const freshRect = measureCard(activeBook);
    if (freshRect) setOriginRect(freshRect);
    setDragY(0);
    if (reducedMotion || !freshRect) {
      setSheetPhase('closed');
      setActiveBook(null);
      return;
    }
    setSheetPhase('closing');
    closeTimerRef.current = window.setTimeout(() => {
      setSheetPhase('closed');
      setActiveBook(null);
      closeTimerRef.current = 0;
    }, 390);
  }, [activeBook, measureCard, reducedMotion]);

  useEffect(() => () => {
    if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
  }, []);

  // 计算 FLIP transform（仅动画 transform / opacity / border-radius，严格 60fps）
  const sheetStyle = useMemo<CSSProperties>(() => {
    if (dragY > 0 && sheetPhase === 'open') {
      const progress = Math.min(1, dragY / 260);
      const scale = 1 - progress * 0.14;
      const radius = Math.round(progress * 38);
      return {
        transform: `translate3d(0, ${dragY * 0.65}px, 0) scale(${scale.toFixed(4)})`,
        borderRadius: `${radius}px`,
        transformOrigin: 'center top',
      };
    }
    if ((sheetPhase === 'from' || sheetPhase === 'closing') && originRect && !reducedMotion) {
      const vw = Math.max(1, window.innerWidth);
      const vh = Math.max(1, window.innerHeight);
      const sx = originRect.width / vw;
      const sy = originRect.height / vh;
      return {
        transform: `translate3d(${originRect.left}px, ${originRect.top}px, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)})`,
        borderRadius: `${Math.round(26 / Math.max(sx, 0.2))}px`,
        opacity: sheetPhase === 'closing' ? 0 : 1,
      };
    }
    return {
      transform: 'translate3d(0, 0, 0) scale(1, 1)',
      borderRadius: '0px',
      opacity: 1,
    };
  }, [dragY, sheetPhase, originRect, reducedMotion]);

  const activeItems = activeBook === 'eligible' ? eligibleList : missingList;
  const sheetTopics = useMemo(() => {
    const set = new Set(activeItems.map((p) => p.topic).filter(Boolean));
    return [ALL, ...Array.from(set)];
  }, [activeItems]);
  const filteredSheetItems = useMemo(
    () => (sheetTopic === ALL ? activeItems : activeItems.filter((p) => p.topic === sheetTopic)),
    [activeItems, sheetTopic],
  );

  const auth = rec?.authorized ?? 0;
  const topMissing = rec?.top_missing ?? [];

  return (
    <div className="r-page bl-page po-page po-ins-page">
      {/* 极简苹果顶栏 */}
      <header className="po-ins-top">
        <button type="button" className="po-ins-circle" aria-label="返回" onClick={() => navigate(-1)}>
          <ChevronLeft size={20} strokeWidth={2.2} />
        </button>
        <BillsGlassMenu items={menuItems} />
      </header>

      <div className="r-scroll po-ins-scroll">
        {/* 大标题 + 政策手册副标 */}
        <div className="po-ins-hero-head">
          <h1 className="po-ins-h1">{title}</h1>
          <p className="po-ins-eyebrow">政策手册</p>
        </div>

        {/* 1:1 复刻双并排渐变大卡（左蓝：可领补贴 · 右橙：待补信息） */}
        <section className="po-pb-grid" aria-label="政策手册卡片">
          <button
            ref={blueRef}
            type="button"
            className={`po-pb-card is-blue${activeBook === 'eligible' && (sheetPhase === 'open' || sheetPhase === 'from') ? ' is-hidden-source' : ''}`}
            onClick={() => openPlaybook('eligible')}
          >
            <div className="po-pb-top">
              <span className="po-pb-count">
                <Sparkles size={13} strokeWidth={2.3} />
                {rec ? `${eligibleList.length} 项政策` : '比对中…'}
              </span>
              <h2 className="po-pb-title">可领补贴</h2>
            </div>
            <p className="po-pb-cap">条件对上或可能符合的惠民政策，点开直接申领</p>
          </button>

          <button
            ref={orangeRef}
            type="button"
            className={`po-pb-card is-orange${activeBook === 'missing' && (sheetPhase === 'open' || sheetPhase === 'from') ? ' is-hidden-source' : ''}`}
            onClick={() => openPlaybook('missing')}
          >
            <div className="po-pb-top">
              <span className="po-pb-count">
                <Sparkles size={13} strokeWidth={2.3} />
                {rec ? `${missingList.length} 项政策` : '比对中…'}
              </span>
              <h2 className="po-pb-title">待补信息</h2>
            </div>
            <p className="po-pb-cap">补齐几项基础信息，解锁更多可领补贴</p>
          </button>
        </section>

        {/* 轻盈单行玻璃授权提示（不破坏双卡视觉主角） */}
        {rec && (auth === 0 || topMissing.length > 0) && (
          <Link
            to={topMissing[0] ? `${BASE}/consent?f=${encodeURIComponent(topMissing[0])}` : `${BASE}/consent`}
            className="po-auth-strip"
          >
            <span className="po-auth-strip-ico" aria-hidden="true">
              <ShieldCheck size={16} strokeWidth={2.2} />
            </span>
            <span className="po-auth-strip-tx">
              {auth === 0
                ? '勾选几项基础信息，帮你逐条比对可领补贴'
                : `补上「${topMissing.slice(0, 2).join('」「')}」，可多判断几条政策`}
            </span>
            <span className="po-auth-strip-cta">
              {auth === 0 ? '去授权' : '去补充'}
              <ChevronRight size={13} strokeWidth={2.4} />
            </span>
          </Link>
        )}

        {/* 全部政策列表 + 横向苹果筛选胶囊 */}
        <div className="po-sec-head">
          <h2>全部政策</h2>
          {allData && <span>{filteredAll.length} 项</span>}
        </div>

        {topics.length > 1 && (
          <div className="po-chip-row" role="tablist" aria-label="按主题筛选政策">
            {topics.map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={topic === t}
                className={`po-chip${topic === t ? ' is-on' : ''}`}
                onClick={() => setTopic(t)}
              >
                {t}
              </button>
            ))}
          </div>
        )}

        {allError || recError ? (
          <ErrorState
            message={allError || recError || '加载失败'}
            onRetry={() => {
              reloadRec();
              reloadAll();
            }}
          />
        ) : !allData ? (
          <ListSkeleton />
        ) : (
          <div className="po-list">
            {filteredAll.map((p, i) => (
              <PolicyCard key={p.code} p={p} i={i} showStatus={auth > 0} />
            ))}
          </div>
        )}
      </div>

      {/* ==================== 全屏共享元素展开 Sheet（下滑缩回原卡） ==================== */}
      {activeBook && sheetPhase !== 'closed' && (
        <>
          <div
            className={`po-sheet-backdrop${sheetPhase === 'open' ? ' is-open' : ''}`}
            onClick={closePlaybook}
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-modal="true"
            aria-label={activeBook === 'eligible' ? '可领补贴' : '待补信息'}
            className={`po-sheet ${activeBook === 'eligible' ? 'is-blue' : 'is-orange'}${dragY === 0 && sheetPhase !== 'from' ? ' is-animating' : ''}${sheetPhase === 'closing' ? ' is-closing' : ''}${sheetPhase === 'from' ? ' is-from' : ''}`}
            style={sheetStyle}
            onPointerDown={(e) => {
              if ((sheetScrollRef.current?.scrollTop ?? 0) <= 0) {
                dragRef.current = { startY: e.clientY, dragging: false };
              } else {
                dragRef.current = null;
              }
            }}
            onPointerMove={(e) => {
              const d = dragRef.current;
              if (!d || sheetPhase !== 'open') return;
              const dy = e.clientY - d.startY;
              if (dy > 10 && (sheetScrollRef.current?.scrollTop ?? 0) <= 0) {
                d.dragging = true;
                setDragY(dy);
              } else if (d.dragging && dy <= 0) {
                setDragY(0);
              }
            }}
            onPointerUp={() => {
              const d = dragRef.current;
              dragRef.current = null;
              if (!d?.dragging) return;
              if (dragY > 88) closePlaybook();
              else setDragY(0);
            }}
            onPointerCancel={() => {
              dragRef.current = null;
              setDragY(0);
            }}
          >
            <div className="po-sheet-inner">
              <header className="po-sheet-top">
                <button
                  type="button"
                  className="po-sheet-glass-btn"
                  aria-label="收起返回"
                  onClick={closePlaybook}
                >
                  <ChevronLeft size={20} strokeWidth={2.2} />
                </button>
                <span className="po-sheet-badge">政策手册</span>
                <BillsGlassMenu items={menuItems} />
              </header>

              <div className="po-sheet-grab" aria-hidden="true" />

              <div ref={sheetScrollRef} className="po-sheet-scroll">
              <div className="po-sheet-hero">
                <h1>{activeBook === 'eligible' ? '可领补贴' : '待补信息'}</h1>
                <div className="po-sheet-hero-sub">
                  <Sparkles size={14} strokeWidth={2.3} />
                  <span>{activeItems.length} 项政策</span>
                </div>
                {activeBook === 'missing' && (
                  <Link to={`${BASE}/consent`} className="po-sheet-hero-cta">
                    <ShieldCheck size={15} strokeWidth={2.2} />
                    去授权补充信息
                    <ChevronRight size={14} strokeWidth={2.4} />
                  </Link>
                )}
              </div>

              {sheetTopics.length > 1 && (
                <div className="po-sheet-chips" role="tablist" aria-label="按主题筛选">
                  {sheetTopics.map((t) => (
                    <button
                      key={t}
                      type="button"
                      role="tab"
                      aria-selected={sheetTopic === t}
                      className={`po-sheet-chip${sheetTopic === t ? ' is-on' : ''}`}
                      onClick={() => setSheetTopic(t)}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              )}

              {filteredSheetItems.length === 0 ? (
                <div className="po-sheet-empty">
                  {activeBook === 'eligible'
                    ? '先授权几项基础信息，系统就能帮你找出可直接申领的补贴啦'
                    : '太棒了，当前没有缺信息的政策'}
                </div>
              ) : (
                <div className="po-sheet-list">
                  {filteredSheetItems.map((p, i) => (
                    <div key={p.code} className="po-sheet-item-wrap" style={rise(i)}>
                      <PolicyCard p={p} i={i} showStatus />
                    </div>
                  ))}
                </div>
              )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}

function ListSkeleton() {
  return (
    <Skeleton className="po-list">
      {SK_KEYS.map((k) => (
        <div key={k} className="po-item">
          <div className="po-item-top">
            <Sk w={52} h={22} r={999} />
            <Sk w={64} h={16} r={6} />
          </div>
          <Sk w="82%" h={18} r={6} />
          <Sk w="60%" h={14} r={5} />
        </div>
      ))}
    </Skeleton>
  );
}
