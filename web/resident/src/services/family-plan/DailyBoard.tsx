import {
  Briefcase,
  Cake,
  CalendarClock,
  CalendarDays,
  CarFront,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gift,
  ListTodo,
  Mail,
  Plus,
  ShoppingCart,
  Sparkles,
  UsersRound,
  Utensils,
} from 'lucide-react';
import {
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { Button } from '../../components';
import { useStackBack, useTitle } from '../../components/NavBar';
import ActionSheet from './ActionSheet';
import { action, type Context, memberName, type Plan, requestId } from './action-api';
import {
  cnDay,
  fullDate,
  inputSafeDay,
  prefillDay,
  shiftDay,
  validDay,
  weekdayIndex,
  weekStart,
} from './action-intent';
import { BASE } from './api';
import { type BoardRow, datesInMonth, monthFirst, planBoard, shiftMonth } from './daily-model';
import './daily-board.css';
import './maple-pages.css';

const weekChars = ['一', '二', '三', '四', '五', '六', '日'];
const empty: BoardRow[] = [];
const timeStyle = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const short = (day: string) => `${Number(day.slice(5, 7))}月${Number(day.slice(8, 10))}日`;
const monthLabel = (day: string) => `${day.slice(0, 4)}年${Number(day.slice(5, 7))}月`;
const stateText = {
  done: '已完成',
  open: '未完成',
  pending: '待接单',
  respond: '回应',
  late: '已过期',
  expired: '待改时间',
  adjust: '待调整',
  confirm: '待确认',
} as const;
const stepForKey: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function badgeFor(row: BoardRow) {
  if (/买.{0,1}菜|采购|食材|购物|超市/u.test(row.title)) return [ShoppingCart, 'amber'] as const;
  if (/蛋糕/u.test(row.title)) return [Cake, 'coral'] as const;
  if (/接送|接人|开车|接外|接爷|接奶|接孩|接家|接爸|接妈/u.test(row.title)) return [CarFront, 'blue'] as const;
  if (/生日|礼物|庆祝/u.test(row.title)) return [Gift, 'pink'] as const;
  if (/吃饭|备菜|晚饭|晚餐|开饭|做饭|餐桌|聚餐/u.test(row.title)) return [Utensils, 'purple'] as const;
  if (/邮件|消息|联系|通知|回复/u.test(row.title)) return [Mail, 'blue'] as const;
  if (/会议|沟通|讨论|工作|整理/u.test(row.title)) return [Briefcase, 'brown'] as const;
  if (/评审|检查|核对|设计|复习/u.test(row.title)) return [Sparkles, 'amber'] as const;
  return row.task ? ([ListTodo, 'blue'] as const) : ([CalendarClock, 'coral'] as const);
}

/**
 * 1:1 复刻视频顶部 7 天圆环进度：
 * - 无安排：柔灰实心圆
 * - 有安排 0%：浅粉/珊瑚底圆
 * - 1–39%：珊瑚红弧；40–74%：暖琥珀弧；75–100%：翡翠绿弧
 * - 弧线与底色均带平滑过渡，勾选任务时实时扫动
 */
function DayRing({ done, total }: { done: number; total: number }) {
  const percent = total > 0 ? Math.min(100, Math.round((100 * done) / total)) : 0;
  let tone = 'empty';
  if (total > 0) {
    if (percent >= 75) tone = 'high';
    else if (percent >= 40) tone = 'mid';
    else tone = 'low';
  }
  return (
    <svg className={`fpb-ring is-${tone}`} viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <circle className="fpb-ring-disc" cx="14" cy="14" r="11" />
      <circle
        className="fpb-ring-arc"
        cx="14"
        cy="14"
        r="10"
        pathLength={100}
        strokeDasharray="100"
        strokeDashoffset={100 - percent}
        style={{ opacity: percent > 0 ? 1 : 0 }}
        transform="rotate(-90 14 14)"
      />
    </svg>
  );
}

function BoardItem({
  row,
  isDone,
  isGliding,
  canToggle,
  onOpen,
  onToggle,
  onPreview,
  busy,
  itemRef,
}: {
  row: BoardRow;
  isDone: boolean;
  isGliding?: boolean;
  canToggle: boolean;
  onOpen?: () => void;
  onToggle?: (source: HTMLButtonElement) => void;
  onPreview?: (source: HTMLButtonElement) => void;
  busy?: boolean;
  itemRef?: (el: HTMLDivElement | null) => void;
}) {
  const [Glyph, tone] = badgeFor(row);
  const state = isDone ? '已完成' : stateText[row.state];
  const hasWordBadge = !isDone && !canToggle && row.state !== 'open' && row.state !== 'pending';

  const body = (
    <>
      <span className={`fpb-tile is-${tone}`} aria-hidden="true">
        <Glyph size={21} strokeWidth={2.1} />
      </span>
      <span className="fpb-row-text">
        <b>{row.title}</b>
        <small>
          <Clock size={12} strokeWidth={2.2} aria-hidden="true" />
          <time dateTime={row.at}>{timeStyle.format(Date.parse(row.at))}</time>
          <span className="fpb-dot" aria-hidden="true">
            ·
          </span>
          <span className="fpb-person">{row.person}</span>
        </small>
      </span>
    </>
  );

  return (
    <div
      ref={itemRef}
      className={`fpb-row${isDone ? ' is-done' : ''}${isGliding ? ' is-gliding' : ''}`}
      data-row-key={row.key}
    >
      {onPreview ? (
        <button
          className="fpb-row-link fpb-preview-row"
          type="button"
          aria-label={`${row.title}，${state}`}
          aria-haspopup="dialog"
          onClick={(e) => onPreview(e.currentTarget)}
        >
          {body}
        </button>
      ) : (
        <Link
          className="fpb-row-link"
          aria-label={`${row.title}，${state}`}
          to={`${BASE}/action/${encodeURIComponent(row.plan.id)}${row.task ? `?task=${encodeURIComponent(row.task.id)}` : ''}`}
          onClick={onOpen}
        >
          {body}
        </Link>
      )}

      {hasWordBadge ? (
        <span className={`fpb-status-word is-${row.state}`}>{state}</span>
      ) : canToggle && onToggle ? (
        <button
          type="button"
          className={`fpb-check${isDone ? ' is-checked' : ''}`}
          disabled={busy}
          aria-pressed={isDone}
          aria-label={isDone ? `取消完成：${row.title}` : `标记完成：${row.title}`}
          onClick={(ev) => onToggle(ev.currentTarget)}
        >
          <i>{isDone && <Check size={14} strokeWidth={3} aria-hidden="true" />}</i>
        </button>
      ) : (
        <span className={`fpb-check is-static${isDone ? ' is-checked' : ''}`} aria-hidden="true">
          <i>{isDone && <Check size={14} strokeWidth={3} />}</i>
        </span>
      )}
    </div>
  );
}

function CalendarPicker({
  selected,
  today,
  pick,
  allHref,
  onClose,
}: {
  selected: string;
  today: string;
  pick: (day: string) => void;
  allHref?: string;
  onClose?: () => void;
}) {
  const [month, setMonth] = useState(() => monthFirst(selected));
  const [focusedDay, setFocusedDay] = useState(selected);
  const toFocus = useRef('');
  const active = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (toFocus.current === focusedDay) {
      toFocus.current = '';
      active.current?.focus({ preventScroll: true });
    }
  }, [focusedDay]);
  const later = shiftMonth(month, 1);
  const earlier = shiftMonth(month, -1);
  const dates = datesInMonth(month);
  const keyNav = (event: KeyboardEvent<HTMLButtonElement>, date: string) => {
    const step = stepForKey[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const target = shiftDay(date, step);
    if (!validDay(target)) return;
    toFocus.current = target;
    setMonth(monthFirst(target));
    setFocusedDay(target);
  };
  const showMonth = (next: string) => {
    setMonth(next);
    setFocusedDay(monthFirst(selected) === next ? selected : next);
  };

  return (
    <div className="fpb-calendar">
      <div className="fpb-cal-toolbar">
        <button type="button" aria-label="上个月" disabled={!validDay(earlier)} onClick={() => showMonth(earlier)}>
          <ChevronLeft size={21} aria-hidden />
        </button>
        <strong aria-live="polite">{monthLabel(month)}</strong>
        <button type="button" aria-label="下个月" disabled={!validDay(later)} onClick={() => showMonth(later)}>
          <ChevronRight size={21} aria-hidden />
        </button>
      </div>
      <fieldset className="fpb-cal-grid" aria-label="日期选择">
        {weekChars.map((word) => (
          <span key={word} aria-hidden>
            {word}
          </span>
        ))}
        {weekChars.slice(0, weekdayIndex(month)).map((name) => (
          <i key={name} aria-hidden />
        ))}
        {dates.map((day) => (
          <button
            type="button"
            key={day}
            data-month-date={day}
            aria-label={fullDate(day)}
            aria-pressed={day === selected}
            aria-current={day === today ? 'date' : undefined}
            ref={day === focusedDay ? active : undefined}
            tabIndex={day === focusedDay ? 0 : -1}
            onKeyDown={(event) => keyNav(event, day)}
            onClick={() => pick(day)}
          >
            {Number(day.slice(8))}
          </button>
        ))}
      </fieldset>
      <div className="fpb-cal-foot">
        <button type="button" className="fpb-today" onClick={() => pick(today)}>
          回到今天
        </button>
        {allHref && (
          <Link to={allHref} className="fpb-all-link" onClick={onClose}>
            查看全部安排
            <ChevronRight size={15} aria-hidden />
          </Link>
        )}
      </div>
    </div>
  );
}

type Panel = 'calendar' | 'members' | 'compose' | 'waiting' | 'preview-record';
export default function DailyBoard({
  data,
  reload,
  composer,
  preview,
}: { data: Context } & (
  | {
      reload: () => void;
      composer: (defaultDay: string, close: () => void, formId: string) => ReactNode;
      preview?: never;
    }
  | {
      reload?: never;
      composer?: never;
      preview: { now: number };
    }
)) {
  const composeForm = useId();
  const [search, setSearch] = useSearchParams();
  const request = search.get('day');
  const nav = useNavigate();
  const stackBack = useStackBack();
  const [panel, setPanel] = useState<Panel>();
  const [sampleRow, setSampleRow] = useState<BoardRow>();
  const [localPlans, setLocalPlans] = useState<Record<string, Plan>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();

  // 两阶段完成动效状态：visualDone 立即触发绿勾弹出/卡片淡化/周圆环扫动；settledOrder 延迟 170ms 触发 FLIP 滑到底部
  const [visualDone, setVisualDone] = useState<Record<string, boolean>>({});
  const [settledDone, setSettledDone] = useState<Record<string, number>>({});
  const [glidingKey, setGlidingKey] = useState<string | null>(null);
  const [slideDir, setSlideDir] = useState<'next' | 'prev' | ''>('');
  const orderSeq = useRef(1);
  const timers = useRef<number[]>([]);

  const savingGuard = useRef(false);
  const attempt = useRef({ key: '', plan: '', time: '', task: '' });
  const trigger = useRef<HTMLButtonElement | null>(null);
  const selectedDate = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef('');

  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const prevTops = useRef<Map<string, number>>(new Map());
  const prevDay = useRef('');

  const now = preview?.now ?? Date.now();
  const today = cnDay(now);
  const selected = validDay(request) ? request : today;
  const start = weekStart(selected);
  const dates = Array.from({ length: 7 }, (_, i) => shiftDay(start, i));

  useEffect(() => {
    return () => {
      for (const t of timers.current) window.clearTimeout(t);
    };
  }, []);

  const merged = useMemo(
    () => ({
      ...data,
      plans: data.plans.map((plan) => {
        const local = localPlans[plan.id];
        return local && local.revision > plan.revision ? local : plan;
      }),
    }),
    [data, localPlans],
  );

  const { days, waiting } = planBoard(merged, now);
  const rawRows = days.get(selected) || empty;

  const isRowVisuallyDone = useCallback(
    (row: BoardRow) => {
      if (row.key in visualDone) return visualDone[row.key];
      return row.state === 'done';
    },
    [visualDone],
  );

  const isRowSettledDone = useCallback(
    (row: BoardRow) => {
      if (row.key in settledDone) return settledDone[row.key] > 0;
      return row.state === 'done';
    },
    [settledDone],
  );

  // 未完成在前（按时间），已完成在后（按勾选顺序叠加）
  const orderedRows = useMemo(() => {
    const undone: BoardRow[] = [];
    const completed: { row: BoardRow; seq: number }[] = [];
    for (const row of rawRows) {
      if (isRowSettledDone(row)) {
        completed.push({ row, seq: settledDone[row.key] ?? 0 });
      } else {
        undone.push(row);
      }
    }
    completed.sort((a, b) => a.seq - b.seq);
    return [...undone, ...completed.map((c) => c.row)];
  }, [rawRows, isRowSettledDone, settledDone]);

  const orderedSignature = orderedRows.map((r) => r.key).join('|');

  // FLIP 列表重排滑入动效
  useLayoutEffect(() => {
    const dayChanged = prevDay.current !== selected;
    prevDay.current = selected;
    const keys = orderedSignature ? orderedSignature.split('|') : [];

    const nextTops = new Map<string, number>();
    for (const key of keys) {
      const el = itemRefs.current.get(key);
      if (el) nextTops.set(key, el.getBoundingClientRect().top);
    }

    if (!dayChanged && !prefersReducedMotion() && prevTops.current.size > 0) {
      for (const key of keys) {
        const el = itemRefs.current.get(key);
        const oldTop = prevTops.current.get(key);
        const newTop = nextTops.get(key);
        if (!el || oldTop === undefined || newTop === undefined) continue;
        const dy = oldTop - newTop;
        if (Math.abs(dy) < 1) continue;
        el.style.transition = 'none';
        el.style.transform = `translate3d(0, ${dy}px, 0)`;
        el.getBoundingClientRect();
        requestAnimationFrame(() => {
          el.style.transition = 'transform 0.54s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.35s ease';
          el.style.transform = '';
        });
      }
    }

    prevTops.current = nextTops;
  }, [orderedSignature, selected]);

  const doneCountForDay = (dayRows: BoardRow[]) => {
    let n = 0;
    for (const r of dayRows) {
      if (isRowVisuallyDone(r)) n += 1;
    }
    return n;
  };

  const replyOnly = waiting.every((row) => row.state === 'respond');
  const isToday = today === selected;
  const focusedDraft = prefillDay(selected, now) ? selected : inputSafeDay(now);

  useTitle(preview ? '家庭规划 · 测试数据' : '家庭规划');
  useEffect(() => {
    if (pendingFocus.current === selected) {
      pendingFocus.current = '';
      selectedDate.current?.focus({ preventScroll: true });
    }
  }, [selected]);

  const setDay = (day: string, refocus = false) => {
    if (!validDay(day)) return;
    if (day !== selected) setSlideDir(day > selected ? 'next' : 'prev');
    if (refocus && selected === day) {
      selectedDate.current?.focus({ preventScroll: true });
      return;
    }
    pendingFocus.current = refocus ? day : '';
    setSearch({ day }, { replace: true });
  };

  const keyNav = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step =
      event.key === 'Home'
        ? -weekdayIndex(selected)
        : event.key === 'End'
          ? 6 - weekdayIndex(selected)
          : stepForKey[event.key];
    if (step === undefined) return;
    event.preventDefault();
    setDay(shiftDay(selected, step), true);
  };

  const open = (next: Panel, source: HTMLButtonElement) => {
    trigger.current = source;
    setPanel(next);
  };
  const close = () => setPanel(undefined);

  const openSampleRow = (row: BoardRow, source?: HTMLButtonElement) => {
    if (!preview) return;
    if (source) trigger.current = source;
    setSampleRow(row);
    setPanel('preview-record');
  };

  const canComplete = (row: BoardRow) => {
    if (preview) return true;
    const { plan, task } = row;
    return (
      task?.status === 'accepted' &&
      task.assignee_id === data.me_id &&
      task.available !== false &&
      (plan.status === 'active' || plan.status === 'ready') &&
      (plan.tasks[0]?.id !== task.id || plan.bought.length >= plan.shopping.length)
    );
  };

  const canUndo = (row: BoardRow) => {
    if (preview) return true;
    const { plan, task } = row;
    return (
      task?.status === 'done' &&
      (task.assignee_id === data.me_id || plan.owner_id === data.me_id) &&
      (plan.status === 'active' || plan.status === 'ready')
    );
  };

  const scheduleReorder = (key: string, toDone: boolean) => {
    const delay = prefersReducedMotion() ? 0 : 170;
    const t1 = window.setTimeout(() => {
      setGlidingKey(key);
      setSettledDone((prev) => ({
        ...prev,
        [key]: toDone ? orderSeq.current++ : 0,
      }));
      const t2 = window.setTimeout(() => {
        setGlidingKey((cur) => (cur === key ? null : cur));
      }, 580);
      timers.current.push(t2);
    }, delay);
    timers.current.push(t1);
  };

  const handleToggle = async (row: BoardRow, source: HTMLButtonElement) => {
    const currentlyDone = isRowVisuallyDone(row);

    // 预览模式：支持双向勾选演示完整动效（不写入后端）
    if (preview) {
      const next = !currentlyDone;
      setVisualDone((prev) => ({ ...prev, [row.key]: next }));
      scheduleReorder(row.key, next);
      navigator.vibrate?.(10);
      return;
    }

    const nextDone = !currentlyDone;
    if (!reload || savingGuard.current || !row.task) return;
    if (nextDone ? !canComplete(row) : !canUndo(row)) return;
    const { task, plan } = row;
    const anchor = source.parentElement?.querySelector('a');
    const version = `${plan.revision}:${nextDone ? 'done' : 'undone'}`;
    if (attempt.current.plan !== plan.id || attempt.current.task !== task.id || attempt.current.time !== version) {
      attempt.current = { plan: plan.id, task: task.id, time: version, key: requestId() };
    }

    // 立即触发乐观视觉动效（勾选滑落 / 取消勾选平滑弹回）
    setVisualDone((prev) => ({ ...prev, [row.key]: nextDone }));
    scheduleReorder(row.key, nextDone);
    navigator.vibrate?.(10);

    savingGuard.current = true;
    setSaving(true);
    setFeedback(undefined);
    try {
      const result = await action(plan, { type: nextDone ? 'done' : 'undone', task_id: task.id }, attempt.current.key);
      setLocalPlans((old) => ({ ...old, [result.id]: result }));
      requestAnimationFrame(() => anchor?.focus({ preventScroll: true }));
    } catch (error) {
      // 失败回滚乐观状态
      setVisualDone((prev) => {
        const next = { ...prev };
        delete next[row.key];
        return next;
      });
      setSettledDone((prev) => {
        const next = { ...prev };
        delete next[row.key];
        return next;
      });
      if (error instanceof ApiError && [401, 403, 404, 409].includes(error.status)) {
        attempt.current = { key: '', plan: '', task: '', time: '' };
        setLocalPlans({});
        setFeedback({ error: true, text: '这项安排已更新或不再可用，请按刷新后的状态重试。' });
      } else {
        setFeedback({ error: true, text: error instanceof Error ? error.message : '暂时无法更新，请重试。' });
      }
    } finally {
      savingGuard.current = false;
      setSaving(false);
      reload();
    }
  };

  const back = () => {
    if (preview) {
      nav(`${BASE}/`, { replace: true });
      return;
    }
    if (stackBack) {
      stackBack();
      return;
    }
    if ((window.history.state?.idx ?? 0) > 0) nav(-1);
    else nav('/demo/svc', { replace: true });
  };

  return (
    <>
      <div className="r-page fa-page fpb-page" data-preview={preview ? true : undefined} inert={!!panel}>
        <div className="r-scroll fpb-scroll">
          <header className="fpb-header">
            <div className="fpb-topbar">
              <button className="fpb-back" type="button" aria-label="返回" onClick={back}>
                <ChevronLeft size={21} strokeWidth={2.2} aria-hidden />
              </button>
              <div className="fpb-top-actions">
                <button
                  className="fpb-date-pill"
                  type="button"
                  aria-label="选择日期"
                  aria-haspopup="dialog"
                  onClick={(e) => open('calendar', e.currentTarget)}
                >
                  <span>{short(selected)}</span>
                  <ChevronDown size={14} strokeWidth={2.4} aria-hidden />
                </button>
                <button
                  className="fpb-back"
                  type="button"
                  aria-label="家庭成员"
                  aria-haspopup="dialog"
                  onClick={(e) => open('members', e.currentTarget)}
                >
                  <UsersRound size={18} strokeWidth={2.1} aria-hidden />
                </button>
                {preview ? (
                  <button
                    className="fpb-back"
                    type="button"
                    aria-label="样例全部日期"
                    aria-haspopup="dialog"
                    onClick={(e) => open('calendar', e.currentTarget)}
                  >
                    <CalendarDays size={18} strokeWidth={2.1} aria-hidden />
                  </button>
                ) : (
                  <Link className="fpb-back" to={`${BASE}/all?day=${selected}`} aria-label="全部安排">
                    <CalendarDays size={18} strokeWidth={2.1} aria-hidden />
                  </Link>
                )}
              </div>
            </div>
            <div className="fpb-title-row">
              <h1>家庭规划</h1>
              {waiting.length > 0 && (
                <button
                  type="button"
                  className="fpb-waiting-pill"
                  aria-haspopup="dialog"
                  data-waiting={waiting.length}
                  onClick={(e) => open('waiting', e.currentTarget)}
                >
                  {waiting.length} 项{replyOnly ? '待回应' : '待处理'}
                </button>
              )}
            </div>
            {preview && (
              <aside className="fpb-preview-note" aria-label="测试数据说明">
                <span>
                  <b>测试数据 · 只读</b>（可点击圆圈体验动效）
                </span>
                <Link to={`${BASE}/`}>返回真实规划</Link>
              </aside>
            )}
          </header>

          <fieldset className="fpb-week" aria-label="本周日期">
            {dates.map((day, i) => {
              const dayRows = days.get(day) || empty;
              const completed = doneCountForDay(dayRows);
              const isSelected = day === selected;
              const isFuture = day > today;
              return (
                <button
                  type="button"
                  key={day}
                  className={`fpb-day${isSelected ? ' is-selected' : ''}${isFuture && !isSelected ? ' is-future' : ''}`}
                  data-date={day}
                  ref={isSelected ? selectedDate : null}
                  disabled={!validDay(day)}
                  tabIndex={isSelected ? 0 : -1}
                  aria-pressed={isSelected}
                  aria-label={`${fullDate(day)}，${dayRows.length} 项安排，${completed} 项已完成`}
                  aria-current={today === day ? 'date' : undefined}
                  onClick={() => setDay(day)}
                  onKeyDown={keyNav}
                >
                  <span className="fpb-wd">{weekChars[i]}</span>
                  <DayRing done={completed} total={dayRows.length} />
                  <b className="fpb-dn">{Number(day.slice(8))}</b>
                </button>
              );
            })}
          </fieldset>

          <div className="fpb-sec-head">
            <h2>{isToday ? '今日计划' : `${short(selected)}计划`}</h2>
            <button
              type="button"
              className="fpb-add-pill"
              aria-haspopup="dialog"
              onClick={(e) => open('compose', e.currentTarget)}
            >
              添加
              <Plus size={13} strokeWidth={2.6} aria-hidden="true" />
            </button>
          </div>

          <main className="fpb-list" aria-label="当天安排">
            {feedback && (
              <p className={`fpb-feedback${feedback.error ? ' error' : ''}`} role={feedback.error ? 'alert' : 'status'}>
                {feedback.text}
              </p>
            )}
            {orderedRows.length > 0 ? (
              orderedRows.map((row) => {
                const isDone = isRowVisuallyDone(row);
                const actionable = preview ? true : isDone ? canUndo(row) : canComplete(row);
                return (
                  <BoardItem
                    key={row.key}
                    row={row}
                    isDone={isDone}
                    isGliding={glidingKey === row.key}
                    canToggle={actionable}
                    busy={saving && !preview}
                    onPreview={preview ? (source) => openSampleRow(row, source) : undefined}
                    onToggle={actionable ? (source) => void handleToggle(row, source) : undefined}
                    itemRef={(el) => {
                      if (el) itemRefs.current.set(row.key, el);
                      else itemRefs.current.delete(row.key);
                    }}
                  />
                );
              })
            ) : (
              <div className="fpb-empty">
                <CalendarDays size={28} strokeWidth={1.6} aria-hidden />
                <b>{isToday ? '今天还没有安排' : '这一天还没有安排'}</b>
                <small>
                  {preview
                    ? '这个示例日期没有记录，可以切换日期。'
                    : prefillDay(selected, now)
                      ? '点右上角「添加」或右下角 +，一句话开始。'
                      : '过去的日期只供查看，还可以安排接下来的日子。'}
                </small>
              </div>
            )}
            {preview && (
              <Link className="fpb-samples" to={`${BASE}/samples/`}>
                查看原测试样例 <ChevronRight size={15} aria-hidden />
              </Link>
            )}

            <div className="fpb-fab-wrap">
              <button
                className="fpb-new"
                type="button"
                aria-label="添加安排"
                aria-haspopup="dialog"
                onClick={(e) => open('compose', e.currentTarget)}
              >
                <Plus size={26} strokeWidth={2.3} aria-hidden />
              </button>
            </div>
          </main>
        </div>
      </div>

      {panel === 'calendar' && (
        <ActionSheet
          title="选择日期"
          maple
          returnFocus={() => trigger.current}
          initialFocusLabel={fullDate(selected)}
          onClose={close}
        >
          <CalendarPicker
            selected={selected}
            today={today}
            allHref={preview ? undefined : `${BASE}/all?day=${selected}`}
            onClose={close}
            pick={(day) => {
              setDay(day);
              close();
            }}
          />
        </ActionSheet>
      )}
      {panel === 'compose' && (
        <ActionSheet
          title="添加安排"
          maple
          footer={
            preview ? undefined : (
              <Button form={composeForm} type="submit" kind="primary" block>
                生成安排草稿
              </Button>
            )
          }
          subtitle={`${fullDate(focusedDraft)} · 北京时间`}
          returnFocus={() => trigger.current}
          onClose={close}
        >
          {preview ? (
            <div className="fpb-preview-detail">
              <p className="fa-message">测试数据 · 只读。这里可以看周视图并体验勾选动效，但不会创建安排或发送邀请。</p>
              <Link className="fa-text-link" to={`${BASE}/`}>
                返回真实家庭规划
              </Link>
            </div>
          ) : (
            <div className="fpb-compose-sheet">
              {focusedDraft !== selected && <p className="fa-hint">所选日期不能再新建，草稿默认使用最近可选的日期。</p>}
              {composer?.(focusedDraft, close, composeForm)}
            </div>
          )}
        </ActionSheet>
      )}
      {panel === 'members' && (
        <ActionSheet
          title="家庭成员"
          subtitle={`${data.members.length} 人`}
          returnFocus={() => trigger.current}
          onClose={close}
        >
          <ul className="fa-household">
            {data.members.map((member) => (
              <li key={member.id}>
                <span className="fa-avatar" data-tone={1 + (member.id % 5)} aria-hidden>
                  {memberName(data, member.id).slice(0, 1)}
                </span>
                <span>{memberName(data, member.id)}</span>
              </li>
            ))}
          </ul>
          <p className="fa-hint">
            {preview ? '这些家人都是虚构的，不会收到邀请。' : '被分工的家人可以收到站内邀请，并选择接受或提出调整。'}
          </p>
        </ActionSheet>
      )}
      {panel === 'preview-record' && preview && sampleRow && (
        <ActionSheet
          title={sampleRow.title}
          subtitle="测试数据 · 只读"
          returnFocus={() => trigger.current}
          onClose={close}
        >
          <div className="fpb-preview-detail">
            <ul>
              <li>状态：{sampleRow.state === 'respond' ? '待你回应' : stateText[sampleRow.state]}</li>
              <li>
                时间：{fullDate(sampleRow.day)} {timeStyle.format(Date.parse(sampleRow.at))}（北京时间）
              </li>
              <li>
                {sampleRow.task ? '负责人' : '发起人'}：
                {sampleRow.task ? sampleRow.person : memberName(data, sampleRow.plan.owner_id)}
              </li>
            </ul>
            <p className="fa-hint">样例不会写入真实家庭，可直接点击右侧圆圈体验完成动效。</p>
          </div>
        </ActionSheet>
      )}
      {panel === 'waiting' && (
        <ActionSheet title="待处理" subtitle="包含其他日期的安排" returnFocus={() => trigger.current} onClose={close}>
          <div className="fpb-inbox">
            {waiting.length ? (
              waiting.map((row, i) => (
                <div key={row.key}>
                  {(i === 0 || row.day !== waiting[i - 1]?.day) && <h3>{short(row.day)}</h3>}
                  <BoardItem
                    row={row}
                    isDone={false}
                    canToggle={false}
                    onOpen={close}
                    onPreview={preview ? () => openSampleRow(row) : undefined}
                  />
                </div>
              ))
            ) : (
              <p className="fa-hint">目前没有待处理的安排。</p>
            )}
          </div>
        </ActionSheet>
      )}
    </>
  );
}
