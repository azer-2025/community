import {
  ArrowUpRight,
  CalendarCheck2,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Lock,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { Button, SourceBadge, useToast } from '../../components';
import { AppleChipGroup } from '../../components/AppleChipGroup';
import { AppleTimePicker } from '../../components/ApplePickers';
import { KidsClock, useKidsClock } from '../../kids/KidsClock';
import { KidsExitSheet } from '../../kids/KidsWorkspace';
import '../../kids/kids-profile.css';
import {
  type DayBucket,
  loadPlans,
  type PlanItem,
  SEED_PLANS,
  SUBJECT_NAMES,
  type Subject,
  savePlans,
} from '../../kids/plan-store';
import { askButler, consumeLearningPlanDraft, type SourceMeta, sendToFamilyPlan } from '../../lib/link-bus';
import { useSession } from '../../shell/session';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem, BillsSheet, BillsSlidingSeg } from '../bills/BillsUi';
import '../bills/bills.css';
import './learning-plan.css';

type Filter = 'all' | Subject;

interface NoteColor {
  name: string;
  top: string;
  body: string;
  line: string;
}

const NOTE_COLORS: readonly NoteColor[] = [
  { name: '鹅黄', top: '#FFF4B8', body: '#FDE876', line: '#EA580C' },
  { name: '嫩绿', top: '#DDF9C8', body: '#B9F09E', line: '#16A34A' },
  { name: '蜜桃', top: '#FFE1D1', body: '#FBC6AD', line: '#E11D48' },
  { name: '晴蓝', top: '#DCE8FD', body: '#C0D6FB', line: '#2563EB' },
  { name: '樱粉', top: '#FDDCEF', body: '#F9B9DE', line: '#DB2777' },
  { name: '浅紫', top: '#E9DDFD', body: '#D3BDFB', line: '#7C3AED' },
  { name: '薄荷', top: '#D5F8EA', body: '#AEF0D6', line: '#0D9488' },
];

const FILTER_ORDER: Filter[] = ['all', 'chinese', 'math', 'english'];
const FILTER_OPTIONS = [
  { value: 'all', label: '全部' },
  { value: 'chinese', label: '语文' },
  { value: 'math', label: '数学' },
  { value: 'english', label: '英语' },
] as const;

const DURATIONS = [15, 25, 30, 45, 60] as const;

function noteStyle(colorIdx: number): CSSProperties {
  const c = NOTE_COLORS[((colorIdx % NOTE_COLORS.length) + NOTE_COLORS.length) % NOTE_COLORS.length];
  return { '--note-top': c.top, '--note-body': c.body, '--note-line': c.line } as CSSProperties;
}

function dateSubtitle(day: DayBucket): string {
  const d = new Date();
  if (day === 'tomorrow') d.setDate(d.getDate() + 1);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function sortByTime(a: PlanItem, b: PlanItem) {
  if (a.day !== b.day) return a.day === 'today' ? -1 : 1;
  return a.time.localeCompare(b.time);
}

interface LeavingCard {
  item: PlanItem;
  dir: 'next' | 'prev';
  seq: number;
  fx: number;
  fy: number;
  fr: number;
}

function KidsPlanHero({
  todayTodoCount,
  totalCount,
  hideDone,
  onToggleHideDone,
  onNew,
  onOpenExit,
}: {
  todayTodoCount: number;
  totalCount: number;
  hideDone: boolean;
  onToggleHideDone: () => void;
  onNew: () => void;
  onOpenExit: () => void;
}) {
  const { status } = useKidsClock();
  const leftMin = status ? Math.max(0, Math.ceil(status.left_seconds / 60)) : 60;
  const lowTime = status ? leftMin <= 5 : false;

  return (
    <div className="kw-prof-wrap">
      <header className="kw-prof-topbar">
        <button
          type="button"
          className="kw-prof-gear"
          aria-label="家长退出儿童模式"
          title="家长退出儿童模式"
          onClick={onOpenExit}
        >
          <Lock size={18} strokeWidth={2} />
        </button>
      </header>

      <section className="kw-prof-hero kw-prof-in" style={{ '--i': 0 } as CSSProperties}>
        <div className="kw-hub-badge is-mint" aria-hidden="true">
          <CalendarCheck2 size={33} strokeWidth={1.85} />
        </div>
        <h1 className="kw-prof-name">学习规划</h1>
        <p className="kw-prof-sub">
          {todayTodoCount > 0 ? `今日还有 ${todayTodoCount} 张便签待完成` : '今日便签已全部完成'}
        </p>
        <div className="kw-prof-pills">
          <button type="button" className="kw-prof-pill is-primary" onClick={onNew}>
            <Plus size={15} strokeWidth={2.2} />
            新建便签
          </button>
          <button type="button" className="kw-prof-pill" onClick={onToggleHideDone}>
            {hideDone ? <Eye size={14} strokeWidth={2} /> : <EyeOff size={14} strokeWidth={2} />}
            {hideDone ? '显示已完成' : '隐藏已完成'}
          </button>
        </div>
      </section>

      <section className="kw-prof-stats kw-prof-in" style={{ '--i': 1 } as CSSProperties} aria-label="学习规划概览">
        <div className={`kw-prof-stat${lowTime ? ' is-low' : ''}`}>
          <small>剩余时长</small>
          <strong>{leftMin} 分钟</strong>
        </div>
        <div className="kw-prof-stat">
          <small>今日待办</small>
          <strong>{todayTodoCount} 项</strong>
        </div>
        <div className="kw-prof-stat">
          <small>全部便签</small>
          <strong>{totalCount} 张</strong>
        </div>
      </section>
    </div>
  );
}

function PushPin({ style, bounceKey }: { style?: CSSProperties; bounceKey?: number }) {
  return (
    <div
      key={bounceKey}
      className={`lp-pin${bounceKey !== undefined ? ' is-bounce' : ''}`}
      style={style}
      aria-hidden="true"
    >
      <span className="lp-pin-shadow" />
      <span className="lp-pin-base" />
      <span className="lp-pin-stem" />
      <span className="lp-pin-head" />
    </div>
  );
}

function StickyNoteCard({
  item,
  className,
  style,
  showContent = false,
  onToggleDone,
  onJump,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
}: {
  item: PlanItem;
  className: string;
  style?: CSSProperties;
  showContent?: boolean;
  onToggleDone?: () => void;
  onJump?: (to: string) => void;
  onPointerDown?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerCancel?: (e: ReactPointerEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      className={`lp-note ${className}${item.done ? ' is-done' : ''}`}
      style={{ ...noteStyle(item.color), ...style }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
    >
      <div className="lp-note-strip">
        <span>{showContent ? SUBJECT_NAMES[item.subject] : ''}</span>
        <span className="lp-note-strip-right">
          {showContent ? (item.done ? '已完成' : `${item.minutes} 分钟`) : ''}
        </span>
      </div>

      {showContent ? (
        <div className="lp-note-body">
          <span className="lp-note-title-wrap">
            <span className="lp-note-title">{item.title}</span>
            {item.done && (
              <svg className="lp-note-strike" viewBox="0 0 180 12" preserveAspectRatio="none" aria-hidden="true">
                <path d="M2 7.5 Q 60 3.2, 178 6.4" />
              </svg>
            )}
          </span>
          {item.focus && (
            <span className="lp-note-mid">
              完成 <b>{item.focus}</b>
            </span>
          )}
          <span className="lp-note-time-wrap">
            {item.day === 'today' ? '今天' : '明天'}
            <span className="lp-note-time">
              {item.time}
              {!item.done && (
                <svg className="lp-note-underline" viewBox="0 0 120 12" preserveAspectRatio="none" aria-hidden="true">
                  <path d="M2 8.5 Q 40 3.5, 118 6.2" />
                </svg>
              )}
            </span>
          </span>
        </div>
      ) : (
        <div className="lp-note-body" aria-hidden="true" />
      )}

      {showContent && (
        <div className="lp-note-foot">
          <button
            type="button"
            className="lp-note-action"
            onClick={() => {
              if (!item.done && item.link && onJump) onJump(item.link.to);
              else onToggleDone?.();
            }}
          >
            {item.done ? '已完成 · 点击恢复' : item.link ? item.link.label : '标记为已完成'}
            <ArrowUpRight size={14} strokeWidth={2.5} aria-hidden="true" />
          </button>
          <span className="lp-note-sub">左右拖动翻页 · 点击便签编辑</span>
        </div>
      )}
    </div>
  );
}

function LearningPlanPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { kids } = useSession();
  const [items, setItems] = useState<PlanItem[]>(loadPlans);
  const [filter, setFilter] = useState<Filter>('all');
  const [paneDir, setPaneDir] = useState<'none' | 'fwd' | 'back'>('none');
  const [hideDone, setHideDone] = useState(false);
  const [idx, setIdx] = useState(0);
  const [enterDir, setEnterDir] = useState<'none' | 'next' | 'prev'>('none');
  const [leaving, setLeaving] = useState<LeavingCard | null>(null);
  const [pinSeq, setPinSeq] = useState(0);
  const [stageSeq, setStageSeq] = useState(0);
  const leaveTimer = useRef<number | null>(null);
  const seqRef = useRef(0);

  // 1:1 跟手拖拽状态
  const [drag, setDrag] = useState({ active: false, dx: 0, dy: 0 });
  const dragRef = useRef({ down: false, locked: false, sx: 0, sy: 0, st: 0, id: -1, dx: 0, dy: 0 });

  // Sheet 状态（新增 / 编辑）
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<PlanItem | null>(null);
  const [fTitle, setFTitle] = useState('');
  const [fFocus, setFFocus] = useState('');
  const [fSubject, setFSubject] = useState<Subject>('math');
  const [fDay, setFDay] = useState<DayBucket>('today');
  const [fTime, setFTime] = useState('19:30');
  const [fMinutes, setFMinutes] = useState(30);
  const [fColor, setFColor] = useState(0);
  const [draftSource, setDraftSource] = useState<SourceMeta | null>(null);

  useEffect(() => {
    const draft = consumeLearningPlanDraft();
    if (!draft) return;
    setEditing(null);
    setFTitle(draft.title.slice(0, 24));
    setFFocus((draft.focus ?? '').slice(0, 32));
    setFSubject(draft.subject ?? 'math');
    setFDay(draft.day ?? 'today');
    setFTime('19:30');
    setFMinutes(draft.minutes ?? 25);
    setDraftSource(draft.source);
    setSheetOpen(true);
  }, []);

  useEffect(() => {
    savePlans(items);
  }, [items]);

  useEffect(
    () => () => {
      if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
    },
    [],
  );

  const filtered = useMemo(() => {
    return items
      .filter((it) => (filter === 'all' ? true : it.subject === filter))
      .filter((it) => (hideDone ? !it.done : true))
      .sort(sortByTime);
  }, [items, filter, hideDone]);

  const stack = filtered;
  const safeIdx = stack.length === 0 ? 0 : Math.min(idx, stack.length - 1);
  const front = stack[safeIdx] ?? null;

  const todayList = useMemo(() => filtered.filter((i) => i.day === 'today'), [filtered]);
  const tomorrowList = useMemo(() => filtered.filter((i) => i.day === 'tomorrow'), [filtered]);
  const todayTodoCount = useMemo(() => items.filter((i) => i.day === 'today' && !i.done).length, [items]);

  const step = (dir: 'next' | 'prev', from = { fx: 0, fy: 0, fr: 0 }) => {
    if (stack.length <= 1 || !front) return;
    const nextIdx = dir === 'next' ? (safeIdx + 1) % stack.length : (safeIdx - 1 + stack.length) % stack.length;
    seqRef.current += 1;
    setLeaving({ item: front, dir, seq: seqRef.current, ...from });
    setEnterDir(dir);
    setIdx(nextIdx);
    setPinSeq((n) => n + 1);
    if (leaveTimer.current) window.clearTimeout(leaveTimer.current);
    leaveTimer.current = window.setTimeout(() => setLeaving(null), 370);
  };

  const onNoteDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button')) return;
    dragRef.current = {
      down: true,
      locked: false,
      sx: e.clientX,
      sy: e.clientY,
      st: performance.now(),
      id: e.pointerId,
      dx: 0,
      dy: 0,
    };
  };

  const onNoteMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.down || e.pointerId !== d.id) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.locked) {
      if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.35) {
        d.down = false;
        return;
      }
      d.locked = true;
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    d.dx = dx;
    d.dy = dy;
    setDrag({ active: true, dx, dy });
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, cancelled = false) => {
    const d = dragRef.current;
    if (!d.down || e.pointerId !== d.id) return;
    d.down = false;
    if (d.locked && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const elapsed = Math.max(1, performance.now() - d.st);
    const vx = d.dx / elapsed;
    const wasLocked = d.locked;
    const dx = d.dx;
    const dy = d.dy;
    setDrag({ active: false, dx: 0, dy: 0 });
    if (cancelled) return;
    if (!wasLocked && front) {
      openEdit(front);
      return;
    }
    if (stack.length > 1 && (Math.abs(dx) > 68 || Math.abs(vx) > 0.42)) {
      step(dx < 0 ? 'next' : 'prev', { fx: dx, fy: dy * 0.25, fr: dx * 0.065 });
    }
  };

  const toggleDone = (id: string) => {
    setItems((cur) => cur.map((it) => (it.id === id ? { ...it, done: !it.done } : it)));
  };

  const openNew = () => {
    setEditing(null);
    setDraftSource(null);
    setFTitle('');
    setFFocus('');
    setFSubject(filter === 'all' ? 'math' : filter);
    setFDay('today');
    setFTime('19:30');
    setFMinutes(30);
    setFColor(items.length % NOTE_COLORS.length);
    setSheetOpen(true);
  };

  const openEdit = (it: PlanItem) => {
    setEditing(it);
    setDraftSource(null);
    setFTitle(it.title);
    setFFocus(it.focus);
    setFSubject(it.subject);
    setFDay(it.day);
    setFTime(it.time);
    setFMinutes(it.minutes);
    setFColor(it.color);
    setSheetOpen(true);
  };

  const submitForm = () => {
    const title = fTitle.trim();
    if (!title) return;
    if (editing) {
      setItems((cur) =>
        cur.map((it) =>
          it.id === editing.id
            ? {
                ...it,
                title,
                focus: fFocus.trim(),
                subject: fSubject,
                day: fDay,
                time: fTime,
                minutes: fMinutes,
                color: fColor,
              }
            : it,
        ),
      );
      toast('已更新学习计划');
    } else {
      const next: PlanItem = {
        id: `p-${Date.now()}`,
        subject: fSubject,
        title,
        focus: fFocus.trim(),
        day: fDay,
        time: fTime,
        minutes: fMinutes,
        color: fColor,
        done: false,
        ...(draftSource?.to ? { link: { label: `回到${draftSource.label}`, to: draftSource.to } } : {}),
      };
      setItems((cur) => [next, ...cur]);
      setIdx(0);
      setEnterDir('prev');
      setPinSeq((n) => n + 1);
      setDraftSource(null);
      toast('已贴上一张新便签');
    }
    setSheetOpen(false);
  };

  const removeEditing = () => {
    if (!editing) return;
    if (!window.confirm(`撕掉「${editing.title}」这张便签？`)) return;
    setItems((cur) => cur.filter((it) => it.id !== editing.id));
    setSheetOpen(false);
    setPinSeq((n) => n + 1);
    toast('已删除');
  };

  const menuItems: BillsMenuItem[] = [
    ...(!kids
      ? [
          {
            key: 'ai',
            label: '问 AI 管家排计划',
            icon: <Sparkles size={17} strokeWidth={2} />,
            onClick: () => {
              const todo = items.filter((i) => i.day === 'today' && !i.done);
              askButler(navigate, {
                prompt:
                  todo.length > 0
                    ? `今天还有 ${todo.length} 项学习计划待完成：${todo.map((i) => `${SUBJECT_NAMES[i.subject]}《${i.title}》（${i.minutes}分钟）`).join('、')}。帮我优化一下今晚的先后顺序和休息间隔。`
                    : '今天的学习计划已经全部完成了！帮我规划明天晚上 1.5 小时的语数英复习安排。',
                source: { kind: 'link', label: '学习规划', to: '/s/learning-plan/' },
              });
            },
          } satisfies BillsMenuItem,
        ]
      : []),
    {
      key: 'new',
      label: '新建便签计划',
      icon: <Plus size={17} strokeWidth={2} />,
      onClick: openNew,
    },
    {
      key: 'hide',
      label: hideDone ? '显示已完成' : '隐藏已完成',
      icon: hideDone ? <Eye size={17} strokeWidth={2} /> : <EyeOff size={17} strokeWidth={2} />,
      onClick: () => {
        setHideDone((v) => !v);
        setIdx(0);
        setStageSeq((n) => n + 1);
      },
    },
    {
      key: 'reset',
      label: '恢复示例计划',
      icon: <RotateCcw size={17} strokeWidth={2} />,
      dividerBefore: true,
      onClick: () => {
        setItems(SEED_PLANS);
        setFilter('all');
        setHideDone(false);
        setIdx(0);
        setStageSeq((n) => n + 1);
        setPinSeq((n) => n + 1);
        toast('已恢复示例便签');
      },
    },
  ];

  // 后方最多叠放 3 张错位彩色便签
  const backCards: { item: PlanItem; depth: number }[] = [];
  if (stack.length > 1) {
    const count = Math.min(3, stack.length - 1);
    for (let d = count; d >= 1; d -= 1) {
      const target = stack[(safeIdx + d) % stack.length];
      if (target && target.id !== front?.id) backCards.push({ item: target, depth: d });
    }
  }

  const dragProgress = drag.active ? Math.min(1, Math.abs(drag.dx) / 140) : 0;
  const frontDragStyle: CSSProperties | undefined = drag.active
    ? {
        transform: `translate(${drag.dx}px, ${drag.dy * 0.25}px) rotate(${drag.dx * 0.065}deg) scale(1.018)`,
      }
    : undefined;
  const back1DragStyle: CSSProperties | undefined = drag.active
    ? {
        transition: 'none',
        transform: `rotate(${3.4 * (1 - dragProgress)}deg) translate(${4 * (1 - dragProgress)}px, ${4 * (1 - dragProgress)}px) scale(${0.982 + 0.018 * dragProgress})`,
      }
    : undefined;
  const pinDragStyle: CSSProperties | undefined = drag.active
    ? {
        transition: 'none',
        transform: `translate(-50%, ${-dragProgress * 7}px) scale(${1 + dragProgress * 0.1})`,
      }
    : undefined;

  const [exitOpen, setExitOpen] = useState(false);

  return (
    <div className={`r-page lp-page bl-page${kids ? ' kw-page kw-profile-page' : ''}`}>
      {!kids && (
        <BillsHeader
          title="学习规划"
          right={
            <div className="lp-head-actions">
              <button type="button" className="bl-circle-btn" aria-label="新建计划" onClick={openNew}>
                <Plus size={20} strokeWidth={2.2} />
              </button>
              <BillsGlassMenu items={menuItems} ariaLabel="更多操作" />
            </div>
          }
        />
      )}

      <div className="r-scroll lp-scroll">
        {kids && (
          <KidsPlanHero
            todayTodoCount={todayTodoCount}
            totalCount={items.length}
            hideDone={hideDone}
            onToggleHideDone={() => setHideDone((v) => !v)}
            onNew={openNew}
            onOpenExit={() => setExitOpen(true)}
          />
        )}
        {/* ① 计数与翻页箭头行 */}
        <div className="lp-top-row lp-in" style={{ '--i': 0 } as CSSProperties}>
          <div className="lp-top-title">
            {todayTodoCount} 项待完成 <span>今天</span>
          </div>
          <div className="lp-pager">
            <span key={`${safeIdx}-${stack.length}`} className="lp-pager-num">
              {stack.length === 0 ? '0/0' : `${safeIdx + 1}/${stack.length}`}
            </span>
            <button
              type="button"
              className="lp-arrow"
              aria-label="上一张便签"
              disabled={stack.length <= 1}
              onClick={() => step('prev')}
            >
              <ChevronLeft size={16} strokeWidth={2.2} />
            </button>
            <button
              type="button"
              className="lp-arrow"
              aria-label="下一张便签"
              disabled={stack.length <= 1}
              onClick={() => step('next')}
            >
              <ChevronRight size={16} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {/* ② 图钉便签叠卡舞台（data-no-drawer 阻止误拉外层侧边栏） */}
        <section
          key={stageSeq}
          data-no-drawer
          className={`lp-stage${drag.active ? ' is-dragging' : ''}${stageSeq > 0 ? ' is-pop' : ' lp-in'}`}
          style={stageSeq === 0 ? ({ '--i': 1 } as CSSProperties) : undefined}
          aria-label="置顶学习便签"
        >
          {front ? (
            <>
              <PushPin bounceKey={drag.active ? undefined : pinSeq} style={pinDragStyle} />
              {backCards.map(({ item, depth }) => (
                <StickyNoteCard
                  key={`b-${item.id}`}
                  item={item}
                  className={`is-back-${depth}`}
                  style={depth === 1 ? back1DragStyle : undefined}
                />
              ))}
              {leaving && (
                <StickyNoteCard
                  key={`l-${leaving.seq}`}
                  item={leaving.item}
                  className={`is-leaving-${leaving.dir}`}
                  style={
                    {
                      '--fx': `${leaving.fx}px`,
                      '--fy': `${leaving.fy}px`,
                      '--fr': `${leaving.fr}deg`,
                    } as CSSProperties
                  }
                  showContent
                />
              )}
              <StickyNoteCard
                key={`f-${front.id}-${seqRef.current}`}
                item={front}
                className={`is-front${drag.active ? ' is-dragging' : enterDir === 'next' ? ' is-enter-next' : enterDir === 'prev' ? ' is-enter-prev' : ''}`}
                style={frontDragStyle}
                showContent
                onToggleDone={() => toggleDone(front.id)}
                onJump={(to) => navigate(to)}
                onPointerDown={onNoteDown}
                onPointerMove={onNoteMove}
                onPointerUp={(e) => finishDrag(e, false)}
                onPointerCancel={(e) => finishDrag(e, true)}
              />
            </>
          ) : (
            <div className="lp-empty-stage">
              <span>这一分类暂时没有便签</span>
              <Button onClick={openNew}>
                <Plus size={16} />
                贴一张新计划
              </Button>
            </div>
          )}
        </section>

        {/* ③ 4 段滑动胶囊筛选 */}
        <div className="lp-seg-wrap lp-in" style={{ '--i': 2 } as CSSProperties}>
          <BillsSlidingSeg
            options={FILTER_OPTIONS}
            value={filter}
            onChange={(next) => {
              if (next === filter) return;
              const prevI = FILTER_ORDER.indexOf(filter);
              const nextI = FILTER_ORDER.indexOf(next);
              setPaneDir(nextI >= prevI ? 'fwd' : 'back');
              setFilter(next);
              setIdx(0);
              setEnterDir('none');
              setStageSeq((n) => n + 1);
              setPinSeq((n) => n + 1);
            }}
            ariaLabel="按学科筛选"
          />
        </div>

        {/* ④ 按日期分组的纯白日程卡 */}
        <div
          key={`${filter}-${hideDone}`}
          className={`lp-groups lp-pane${paneDir === 'fwd' ? ' is-fwd' : paneDir === 'back' ? ' is-back' : ''}`}
        >
          {todayList.length > 0 && (
            <PlanGroup
              label="今天"
              date={dateSubtitle('today')}
              list={todayList}
              onToggle={toggleDone}
              onOpen={openEdit}
            />
          )}
          {tomorrowList.length > 0 && (
            <PlanGroup
              label="明天"
              date={dateSubtitle('tomorrow')}
              list={tomorrowList}
              onToggle={toggleDone}
              onOpen={openEdit}
            />
          )}
        </div>
      </div>

      {/* 新增 / 编辑便签 Sheet（顶部带实时图钉便签预览） */}
      <BillsSheet
        open={sheetOpen}
        title={editing ? '编辑便签计划' : '贴一张新计划'}
        subtitle={
          editing
            ? `${SUBJECT_NAMES[editing.subject]} · ${editing.day === 'today' ? '今天' : '明天'} ${editing.time}`
            : '保存到本机学习规划'
        }
        onClose={() => setSheetOpen(false)}
      >
        <div className="lp-form">
          {!editing && draftSource && (
            <div className="src-handoff-bar">
              <SourceBadge {...draftSource} />
              <span>已自动预填，确认后贴上便签</span>
            </div>
          )}
          <div className="lp-sheet-preview-wrap">
            <div className="lp-sheet-preview" style={noteStyle(fColor)}>
              <PushPin />
              <b>{fTitle.trim() || '写下计划标题'}</b>
              <small>
                {SUBJECT_NAMES[fSubject]} · {fDay === 'today' ? '今天' : '明天'} {fTime} · {fMinutes} 分钟
              </small>
            </div>
          </div>

          <label className="lp-field">
            <span>计划标题</span>
            <input
              value={fTitle}
              maxLength={24}
              placeholder="如：分数应用题、英语跟读"
              onChange={(e) => setFTitle(e.target.value)}
            />
          </label>
          <label className="lp-field">
            <span>具体目标（选填）</span>
            <input
              value={fFocus}
              maxLength={32}
              placeholder="如：完成 10 道专项练习"
              onChange={(e) => setFFocus(e.target.value)}
            />
          </label>
          <div className="lp-field">
            <span>学科分类</span>
            <div className="lp-chips">
              {(['chinese', 'math', 'english'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`lp-chip${fSubject === s ? ' is-on' : ''}`}
                  onClick={() => setFSubject(s)}
                >
                  {SUBJECT_NAMES[s]}
                </button>
              ))}
            </div>
          </div>
          <div className="lp-two">
            <div className="lp-field">
              <span>日期</span>
              <AppleChipGroup
                ariaLabel="选择日期"
                options={[
                  { value: 'today', label: '今天' },
                  { value: 'tomorrow', label: '明天' },
                ]}
                value={fDay}
                onChange={setFDay}
              />
            </div>
            <div className="lp-field">
              <span>开始时间</span>
              <AppleTimePicker value={fTime} onChange={setFTime} ariaLabel="开始时间" />
            </div>
          </div>
          <div className="lp-field">
            <span>预计时长</span>
            <AppleChipGroup
              ariaLabel="预计时长"
              options={DURATIONS.map((m) => ({ value: String(m), label: `${m} 分钟` }))}
              value={String(fMinutes)}
              onChange={(v) => setFMinutes(Number(v))}
            />
          </div>
          <div className="lp-field">
            <span>便签纸颜色</span>
            <div className="lp-swatches">
              {NOTE_COLORS.map((c, i) => (
                <button
                  key={c.name}
                  type="button"
                  className={`lp-swatch${fColor === i ? ' is-on' : ''}`}
                  style={{ background: c.body }}
                  aria-label={c.name}
                  onClick={() => setFColor(i)}
                >
                  {fColor === i && <Check size={13} strokeWidth={3} color="#111111" />}
                </button>
              ))}
            </div>
          </div>

          <div className="lp-sheet-btns">
            {editing && (
              <Button
                kind="ghost"
                onClick={() => {
                  toggleDone(editing.id);
                  setSheetOpen(false);
                }}
              >
                {editing.done ? '标记未完成' : '标记完成'}
              </Button>
            )}
            <Button disabled={!fTitle.trim()} onClick={submitForm}>
              {editing ? '保存修改' : '贴到看板'}
            </Button>
          </div>
          {editing && !kids && (
            <Button
              kind="ghost"
              block
              onClick={() => {
                const d = new Date();
                if (editing.day === 'tomorrow') d.setDate(d.getDate() + 1);
                const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                setSheetOpen(false);
                sendToFamilyPlan(navigate, {
                  title: `学习 · ${editing.title}`,
                  planOn: iso,
                  content: `${SUBJECT_NAMES[editing.subject]} · ${editing.time} 开始，预计 ${editing.minutes} 分钟${editing.focus ? `（${editing.focus}）` : ''}`,
                  source: { kind: 'link', label: '学习规划', to: '/s/learning-plan/' },
                });
              }}
            >
              <CalendarPlus size={15} />
              同步到家庭规划
            </Button>
          )}
          {editing && (
            <Button kind="ghost" block onClick={removeEditing} style={{ color: '#e11d48' }}>
              <Trash2 size={15} />
              撕掉这张便签
            </Button>
          )}
        </div>
      </BillsSheet>
      {kids && <KidsExitSheet open={exitOpen} onClose={() => setExitOpen(false)} />}
    </div>
  );
}

function PlanGroup({
  label,
  date,
  list,
  onToggle,
  onOpen,
}: {
  label: string;
  date: string;
  list: PlanItem[];
  onToggle: (id: string) => void;
  onOpen: (item: PlanItem) => void;
}) {
  return (
    <section className="lp-group">
      <div className="lp-group-head">
        {label} <span>{date}</span>
      </div>
      <div className="lp-list">
        {list.map((it, i) => {
          const tilt = i % 2 === 0 ? '-2.8deg' : '2.4deg';
          return (
            <div key={it.id} className="lp-row lp-in" style={{ '--i': i } as CSSProperties}>
              <button
                type="button"
                className={`lp-mini-note${it.done ? ' is-done' : ''}`}
                style={{ ...noteStyle(it.color), '--tilt': tilt } as CSSProperties}
                aria-label={it.done ? `恢复 ${it.title}` : `完成 ${it.title}`}
                onClick={() => onToggle(it.id)}
              >
                {it.done ? <Check size={17} strokeWidth={2.8} /> : it.time}
              </button>
              <button type="button" className="lp-row-main" onClick={() => onOpen(it)}>
                <span className={`lp-row-tx${it.done ? ' is-done' : ''}`}>
                  <b>{it.title}</b>
                  <small>
                    {SUBJECT_NAMES[it.subject]} · {it.minutes} 分钟{it.focus ? ` · ${it.focus}` : ''}
                  </small>
                </span>
                <ChevronRight size={16} className="lp-chev" aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export default function LearningPlanRoutes() {
  const { kids } = useSession();
  const routes = (
    <Routes>
      <Route index element={<LearningPlanPage />} />
    </Routes>
  );
  return kids ? <KidsClock>{routes}</KidsClock> : routes;
}
