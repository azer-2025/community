import {
  Cake,
  CalendarClock,
  CalendarDays,
  CarFront,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Gift,
  ListTodo,
  Plus,
  ShoppingCart,
  UsersRound,
  Utensils,
} from 'lucide-react';
import { type KeyboardEvent, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { Button } from '../../components';
import { useTitle } from '../../components/NavBar';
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
import { type BoardRow, datesInMonth, finished, monthFirst, planBoard, shiftMonth } from './daily-model';
import './daily-board.css';
import './maple-pages.css';

const weekWords = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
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

function badgeFor(row: BoardRow) {
  if (/买.{0,1}菜|采购|食材|购物|超市/u.test(row.title)) return [ShoppingCart, 'orange'] as const;
  if (/蛋糕/u.test(row.title)) return [Cake, 'red'] as const;
  if (/接送|接人|开车|接外|接爷|接奶|接孩|接家|接爸|接妈/u.test(row.title)) return [CarFront, 'blue'] as const;
  if (/生日|礼物|庆祝/u.test(row.title)) return [Gift, 'pink'] as const;
  if (/吃饭|备菜|晚饭|晚餐|开饭|做饭|餐桌|聚餐/u.test(row.title)) return [Utensils, 'purple'] as const;
  return row.task ? ([ListTodo, 'blue'] as const) : ([CalendarClock, 'pink'] as const);
}

function DayRing({ done, total }: { done: number; total: number }) {
  if (done > 0 && done === total)
    return (
      <span className="fpb-ring-complete" aria-hidden>
        <Check size={15} strokeWidth={2.6} />
      </span>
    );
  const percent = total ? Math.round((100 * done) / total) : 0;
  return (
    <svg className="fpb-ring" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      {percent > 0 && (
        <circle
          className="fpb-ring-progress"
          cx="12"
          cy="12"
          r="10"
          pathLength="100"
          strokeDasharray={`${percent} 100`}
          transform="rotate(-90 12 12)"
        />
      )}
    </svg>
  );
}

function BoardItem({
  row,
  onOpen,
  onComplete,
  onPreview,
  busy,
}: {
  row: BoardRow;
  onOpen?: () => void;
  onComplete?: (source: HTMLButtonElement) => void;
  onPreview?: (source: HTMLButtonElement) => void;
  busy?: boolean;
}) {
  const [Glyph, tone] = badgeFor(row);
  const state = stateText[row.state];
  const rowContents = (
    <>
      <Glyph className={`fpb-glyph ${tone}`} size={29} strokeWidth={1.8} aria-hidden />
      <span className="fpb-row-text">
        <b>{row.title}</b>
        <small>
          <time dateTime={row.at}>{timeStyle.format(Date.parse(row.at))}</time> · {row.person}
        </small>
      </span>
      {!onComplete &&
        (row.state === 'done' ? (
          <span className="fpb-status checked" aria-hidden>
            <Check size={22} strokeWidth={2.25} />
          </span>
        ) : row.state === 'open' || row.state === 'pending' ? (
          <span className="fpb-status waiting" aria-hidden />
        ) : (
          <span className={`fpb-status word ${row.state}`} aria-hidden>
            {state}
          </span>
        ))}
    </>
  );
  return (
    <div className="fpb-row">
      {onPreview ? (
        <button
          className="fpb-row-link fpb-preview-row"
          type="button"
          aria-label={`${row.title}，${state}`}
          aria-haspopup="dialog"
          onClick={(e) => onPreview(e.currentTarget)}
        >
          {rowContents}
        </button>
      ) : (
        <Link
          className="fpb-row-link"
          aria-label={`${row.title}，${state}`}
          to={`${BASE}/action/${encodeURIComponent(row.plan.id)}${row.task ? `?task=${encodeURIComponent(row.task.id)}` : ''}`}
          onClick={onOpen}
        >
          {rowContents}
        </Link>
      )}
      {onComplete && (
        <button
          type="button"
          className="fpb-status actionable"
          disabled={busy}
          aria-label={`标记完成：${row.title}`}
          onClick={(ev) => onComplete(ev.currentTarget)}
        >
          <Check size={17} aria-hidden />
        </button>
      )}
    </div>
  );
}

function CalendarPicker({ selected, today, pick }: { selected: string; today: string; pick: (day: string) => void }) {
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
        {weekWords.map((word) => (
          <span key={word} aria-hidden>
            {word.slice(1)}
          </span>
        ))}
        {weekWords.slice(0, weekdayIndex(month)).map((name) => (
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
      <button type="button" className="fpb-today" onClick={() => pick(today)}>
        回到今天
      </button>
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
  const [panel, setPanel] = useState<Panel>();
  const [sampleRow, setSampleRow] = useState<BoardRow>();
  const [localPlans, setLocalPlans] = useState<Record<string, Plan>>({});
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ error: boolean; text: string }>();
  const savingGuard = useRef(false);
  const attempt = useRef({ key: '', plan: '', time: '', task: '' });
  const trigger = useRef<HTMLButtonElement | null>(null);
  const selectedDate = useRef<HTMLButtonElement>(null);
  const pendingFocus = useRef('');
  const now = preview?.now ?? Date.now();
  const today = cnDay(now);
  const selected = validDay(request) ? request : today;
  const start = weekStart(selected);
  const dates = Array.from({ length: 7 }, (_, i) => shiftDay(start, i));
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
  const rows = days.get(selected) || empty;
  const done = finished(rows);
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
    if (preview) return false;
    const { plan, task } = row;
    return (
      task?.status === 'accepted' &&
      task.assignee_id === data.me_id &&
      task.available !== false &&
      (plan.status === 'active' || plan.status === 'ready') &&
      (plan.tasks[0]?.id !== task.id || plan.bought.length >= plan.shopping.length)
    );
  };
  const complete = async (row: BoardRow, source: HTMLButtonElement) => {
    if (preview || !reload || savingGuard.current || !row.task || !canComplete(row)) return;
    const { task, plan } = row;
    const anchor = source.parentElement?.querySelector('a');
    const version = String(plan.revision);
    if (attempt.current.plan !== plan.id || attempt.current.task !== task.id || attempt.current.time !== version) {
      attempt.current = { plan: plan.id, task: task.id, time: version, key: requestId() };
    }
    savingGuard.current = true;
    setSaving(true);
    setFeedback(undefined);
    try {
      const result = await action(plan, { type: 'done', task_id: task.id }, attempt.current.key);
      setLocalPlans((old) => ({ ...old, [result.id]: result }));
      setFeedback({ error: false, text: `已标记完成：${task.title}` });
      requestAnimationFrame(() => anchor?.focus({ preventScroll: true }));
    } catch (error) {
      if (error instanceof ApiError && [401, 403, 404, 409].includes(error.status)) {
        attempt.current = { key: '', plan: '', task: '', time: '' };
        setLocalPlans({});
        setFeedback({ error: true, text: '这项安排已更新或不再可用。请按刷新后的状态重试。' });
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
    if ((window.history.state?.idx ?? 0) > 0) nav(-1);
    else nav('/demo/svc', { replace: true });
  };

  return (
    <>
      <div className="r-page fa-page fpb-page" data-preview={preview ? true : undefined} inert={!!panel}>
        <div className="r-scroll fpb-scroll">
          <header className="fpb-header">
            <div className="fpb-topbar">
              <button className="fpb-glass fpb-back" type="button" aria-label="返回" onClick={back}>
                <ChevronLeft size={24} strokeWidth={2.3} aria-hidden />
              </button>
              <button
                className="fpb-glass fpb-date"
                type="button"
                aria-label="选择日期"
                aria-haspopup="dialog"
                onClick={(e) => open('calendar', e.currentTarget)}
              >
                <span>{short(selected)}</span>
                <ChevronDown size={18} strokeWidth={2.3} aria-hidden />
              </button>
            </div>
            <h1>家庭规划</h1>
            {preview && (
              <aside className="fpb-preview-note" aria-label="测试数据说明">
                <span>
                  <b>测试数据 · 只读</b>
                  <br />
                  演示时间：打开当天 16:00（北京时间）
                </span>
                <Link to={`${BASE}/`}>返回真实家庭规划</Link>
              </aside>
            )}
            <div className="fpb-summary">
              <span aria-live="polite" aria-atomic="true">
                {isToday ? '今天' : short(selected)}有 <b>{rows.length} 项安排</b>
                {waiting.length > 0 && '，'}
                {waiting.length === 0 && rows.length > 0 && (
                  <>
                    ，已完成 {done}/{rows.length}
                  </>
                )}
              </span>
              {waiting.length > 0 && (
                <button
                  type="button"
                  aria-haspopup="dialog"
                  data-waiting={waiting.length}
                  onClick={(e) => open('waiting', e.currentTarget)}
                >
                  {waiting.length} 项{replyOnly ? '等你回应' : '待处理'}
                </button>
              )}
            </div>
          </header>
          <fieldset className="fpb-week" aria-label="本周日期">
            {dates.map((day, i) => {
              const count = days.get(day) || empty;
              const complete = finished(count);
              return (
                <button
                  type="button"
                  key={day}
                  data-date={day}
                  ref={day === selected ? selectedDate : null}
                  disabled={!validDay(day)}
                  tabIndex={selected === day ? 0 : -1}
                  aria-pressed={day === selected}
                  aria-label={`${fullDate(day)}，${count.length} 项安排，${complete} 项已完成`}
                  aria-current={today === day ? 'date' : undefined}
                  onClick={() => setDay(day)}
                  onKeyDown={keyNav}
                >
                  <span>{weekWords[i]}</span>
                  <b>{Number(day.slice(8))}</b>
                  <DayRing done={complete} total={count.length} />
                </button>
              );
            })}
          </fieldset>
          <main className="fpb-list" aria-label="当天安排">
            {feedback && (
              <p className={`fpb-feedback${feedback.error ? ' error' : ''}`} role={feedback.error ? 'alert' : 'status'}>
                {feedback.text}
              </p>
            )}
            {rows.length ? (
              rows.map((row) => (
                <BoardItem
                  row={row}
                  key={row.key}
                  busy={saving}
                  onPreview={preview ? (source) => openSampleRow(row, source) : undefined}
                  onComplete={canComplete(row) ? (source) => void complete(row, source) : undefined}
                />
              ))
            ) : (
              <div className="fpb-empty">
                <CalendarDays size={26} strokeWidth={1.6} aria-hidden />
                <b>{isToday ? '今天还没有安排' : '这一天还没有安排'}</b>
                <small>
                  {preview
                    ? '这个示例日期没有记录，可以切换日期。'
                    : prefillDay(selected, now)
                      ? '点右下角 +，一句话开始。'
                      : '过去的日期只供查看，还可以安排接下来的日子。'}
                </small>
              </div>
            )}
            {preview && (
              <Link className="fpb-samples" to={`${BASE}/samples/`}>
                查看原测试样例 <ChevronRight size={15} aria-hidden />
              </Link>
            )}
          </main>
        </div>
        <nav className="fpb-dock" aria-label="家庭规划工具">
          <div className="fpb-glass fpb-dock-group">
            <button
              type="button"
              aria-label="家庭成员"
              aria-haspopup="dialog"
              onClick={(e) => open('members', e.currentTarget)}
            >
              <UsersRound size={22} aria-hidden />
            </button>
            {preview ? (
              <button
                className="fpb-preview-calendar"
                type="button"
                aria-label="样例全部日期"
                aria-haspopup="dialog"
                onClick={(e) => open('calendar', e.currentTarget)}
              >
                <CalendarDays size={22} aria-hidden />
              </button>
            ) : (
              <Link to={`${BASE}/all?day=${selected}`} aria-label="全部安排">
                <CalendarDays size={22} aria-hidden />
              </Link>
            )}
          </div>
          <button
            className="fpb-new"
            type="button"
            aria-label="添加安排"
            aria-haspopup="dialog"
            onClick={(e) => open('compose', e.currentTarget)}
          >
            <Plus size={30} strokeWidth={2.1} aria-hidden />
          </button>
        </nav>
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
              <Button form={composeForm} type="submit" block>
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
              <p className="fa-message">测试数据 · 只读。这里可以看周视图，但不会创建安排或发送邀请。</p>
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
            <p className="fa-hint">样例不会写入真实家庭，不会勾选任务或发送邀请。</p>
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
                  <BoardItem row={row} onOpen={close} onPreview={preview ? () => openSampleRow(row) : undefined} />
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
