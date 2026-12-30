import {
  CalendarClock,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ListChecks,
  Plus,
  RefreshCcw,
  Sparkles,
  SquarePen,
  Undo2,
  UsersRound,
  XCircle,
} from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useResidentToken } from '../../api/client';
import { ErrorState, NavBar, useLoad } from '../../components';
import { BillsSlidingSeg } from '../bills/BillsUi';
import '../bills/bills.css';
import { LOGIN_PATH } from '../bind/flow';
import { type Context, context, memberName, type Plan, showTime, statusName } from './action-api';
import {
  cnDay,
  fullDate,
  interpret,
  planDate,
  prefillDay,
  retainIntent,
  shiftDay,
  shortDate,
  validDay,
  weekdayIndex,
  weekStart,
} from './action-intent';
import { sampleContext, samples } from './action-samples';
import { BASE } from './api';
import DailyBoard from './DailyBoard';
import { FamilyPlanSkeleton } from './FamilyPlanSkeleton';
import PlanDetail from './pages/ActionDetail';
import Draft from './pages/ActionDraft';
import { PLAN_SCENARIOS, type PlanCategory, resolvePlanMeta, SCENARIO_MAP } from './scenarios';
import './action.css';
import './action-layout.css';
import './maple-pages.css';

export default function ActionRoutes() {
  const token = useResidentToken();
  if (!token) return <Navigate to={`${LOGIN_PATH}?next=${encodeURIComponent(`${BASE}/`)}`} replace />;
  return (
    <Routes key={token}>
      <Route index element={<Dashboard />} />
      <Route path="all" element={<Week />} />
      <Route path="new" element={<Entry kind="draft" />} />
      <Route path="action/:id" element={<Entry kind="detail" />} />
      <Route path="samples" element={<Samples />} />
      <Route path="samples/:id" element={<SampleDetail />} />
      <Route path="*" element={<Navigate to={`${BASE}/`} replace />} />
    </Routes>
  );
}

const samplePath = `${BASE}/samples/`;

function Samples() {
  return (
    <div className="r-page fa-page fa-maple-page fa-maple-samples">
      <NavBar title="家庭规划测试样例" compact />
      <main className="r-scroll fa-wrap">
        <div className="fa-maple-hero">
          <span className="fa-maple-medallion">
            <ListChecks size={30} aria-hidden />
          </span>
          <h2>三种协作进度</h2>
          <p className="fa-maple-caption">测试样例 · 只读</p>
          <p>所有家人和行动单都是虚构的，不会加入你的计划，也不会发邀请。</p>
        </div>
        {['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname) && (
          <div className="fpb-preview-entry">
            <Link className="fa-text-link" to={`${BASE}/preview/`}>
              打开暖白周视图样例 <ChevronRight size={15} aria-hidden />
            </Link>
          </div>
        )}
        <div className="fa-list">
          {samples.map((plan) => {
            const awaiting = plan.tasks.some((t) => t.status === 'pending');
            const declined = plan.tasks.some((t) => t.status === 'declined');
            const state = awaiting ? '待回应' : declined ? '待调整' : statusName[plan.status];
            return (
              <Link key={plan.id} className="fa-row" to={samplePath + plan.id}>
                <span className="fa-icon">
                  <CalendarClock size={19} aria-hidden />
                </span>
                <span className="fa-row-copy">
                  <b>{plan.title}</b>
                  <small>
                    {declined
                      ? '采购部分完成，等发起人重新分工'
                      : awaiting
                        ? '家人尚未接受采购任务'
                        : '已完成分工并确认办成'}
                  </small>
                </span>
                <span className="fa-tag">{state}</span>
                <ChevronRight size={15} aria-hidden />
              </Link>
            );
          })}
        </div>
        <Link className="fa-text-link" to={`${BASE}/`}>
          返回家庭规划
        </Link>
      </main>
    </div>
  );
}

function SampleDetail() {
  const { id } = useParams();
  const sample = samples.find((entry) => entry.id === id);
  if (!sample) return <Navigate replace to={samplePath} />;
  return <PlanDetail key={sample.id} id={sample.id} data={sampleContext} sample={sample} />;
}

function Entry({ kind }: { kind: 'draft' | 'detail' }) {
  const { id } = useParams();
  const [data, reload, error] = useLoad(context);
  if (!data || error) return <Wait error={error} retry={reload} variant={kind} />;
  return kind === 'draft' ? <Draft data={data} /> : <PlanDetail key={id} id={id ?? ''} data={data} />;
}

function Wait({
  error,
  retry,
  variant = 'board',
}: {
  error: string;
  retry: () => void;
  variant?: 'board' | 'detail' | 'draft';
}) {
  const title = variant === 'detail' ? '安排详情' : variant === 'draft' ? '新建安排' : '家庭规划';
  return (
    <div className="r-page fa-page fa-maple-page">
      <NavBar title={title} compact={variant !== 'board'} />
      <div className="r-scroll fa-wrap">
        {error ? <ErrorState message={error} onRetry={retry} /> : <FamilyPlanSkeleton variant={variant} />}
      </div>
    </div>
  );
}

const href = (p: Plan) => `${BASE}/action/${encodeURIComponent(p.id)}`;
const allPath = `${BASE}/all`;
const weekNames = ['一', '二', '三', '四', '五', '六', '日'];
function useBoardAt(path: string) {
  const [data, reload, error] = useLoad(context);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible' && window.location.pathname.replace(/[/]$/, '') === `/r${path}`)
        reload();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const interval = window.setInterval(refresh, 20000);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(interval);
    };
  }, [reload, path]);
  return [data, reload, error] as const;
}

function PlanList({ data, plans }: { data: Context; plans: Plan[] }) {
  return (
    <div className="fa-arch-list">
      {plans.map((plan) => {
        const meta = resolvePlanMeta(plan);
        const def = SCENARIO_MAP[meta.category];
        const Icon = def.icon;
        const doneCount = plan.tasks.filter((t) => t.status === 'done').length;
        return (
          <Link key={plan.id} className="fa-arch-row" to={href(plan)}>
            <span className={`fps-tile is-${def.tone} fa-arch-ic`} aria-hidden="true">
              <Icon size={19} strokeWidth={2.1} />
            </span>
            <span className="fa-arch-copy">
              <b>{plan.title}</b>
              <small>
                {showTime(plan.at)} · {memberName(data, plan.owner_id)}发起 · 分工 {doneCount}/{plan.tasks.length}
              </small>
            </span>
            <span className={`fa-arch-tag${plan.status === 'closed' ? ' is-done' : ''}`}>
              {statusName[plan.status]}
            </span>
            <ChevronRight size={15} className="fa-arch-chev" aria-hidden />
          </Link>
        );
      })}
    </div>
  );
}

const suggestions = [
  { label: '明早 9 点', value: '明天上午九点', icon: CalendarDays },
  { label: '明晚 6 点', value: '明天晚上六点', icon: CalendarDays },
  { label: '2 人', value: '两个人', icon: UsersRound },
  { label: '4 人', value: '四个人', icon: UsersRound },
] as const;

function Composer({ day, onNavigate, formId }: { day: string; onNavigate: () => void; formId: string }) {
  const [sentence, setSentence] = useState('');
  const [category, setCategory] = useState<PlanCategory>();
  const [warning, setWarning] = useState('');
  const [previous, setPrevious] = useState('');
  const field = useRef<HTMLTextAreaElement>(null);
  const sentenceId = useId();
  const token = useResidentToken();
  const nav = useNavigate();

  function fill(value: string) {
    setSentence(value);
    setWarning('');
    field.current?.focus();
    requestAnimationFrame(() => field.current?.setSelectionRange(value.length, value.length));
  }

  const missing = suggestions.filter(({ value }) => !sentence.includes(value)).slice(0, 2);
  const suggested = !sentence || sentence.split('，').every((part) => suggestions.some(({ value }) => value === part));

  return (
    <form
      id={formId}
      className="fa-compose"
      aria-label="一句话开始"
      onSubmit={(e) => {
        e.preventDefault();
        if (!sentence.trim() || !token) {
          setWarning('写下想安排的事，或从下面选一个场景。');
          field.current?.focus();
          return;
        }
        const key = retainIntent(interpret(sentence, Date.now(), day, category), token);
        onNavigate();
        nav(`${BASE}/new?draft=${encodeURIComponent(key)}`);
      }}
    >
      <div className="fa-maple-hero">
        <span className="fa-maple-medallion">
          <Sparkles size={26} aria-hidden />
        </span>
        <h2>
          <label htmlFor={sentenceId}>想安排什么？</label>
        </h2>
      </div>
      <div className="fa-notepad" data-invalid={warning ? true : undefined}>
        <textarea
          id={sentenceId}
          ref={field}
          value={sentence}
          rows={2}
          maxLength={240}
          placeholder="比如：明天 9:00 陪家人复查，或周六晚 6 点四人在家吃"
          aria-invalid={!!warning}
          aria-describedby={`${sentenceId}-hint`}
          onChange={(e) => {
            setSentence(e.target.value);
            setPrevious('');
            setWarning('');
          }}
        />
        <div className="fa-paper-actions">
          <div className="fa-compose-chips">
            {suggested && missing.length > 0 ? (
              missing.map(({ label, value, icon: Icon }) => (
                <button
                  key={label}
                  type="button"
                  aria-label={`填入${label}`}
                  onClick={() => fill([sentence, value].filter(Boolean).join('，'))}
                >
                  <Icon size={16} strokeWidth={1.8} aria-hidden />
                  {label}
                </button>
              ))
            ) : (
              <button
                type="button"
                onClick={() => {
                  fill(previous);
                  setPrevious('');
                  if (!previous) setCategory(undefined);
                }}
              >
                {previous ? <Undo2 size={16} aria-hidden /> : <XCircle size={16} aria-hidden />}
                {previous ? '撤销填入' : '清空'}
              </button>
            )}
          </div>
          <button
            className="fa-plain fa-manual"
            type="button"
            onClick={() => {
              onNavigate();
              nav(`${BASE}/new?manual=1&on=${day}${category ? `&cat=${category}` : ''}`);
            }}
          >
            <SquarePen size={15} strokeWidth={1.8} aria-hidden />
            手动填
          </button>
        </div>
      </div>
      <p id={`${sentenceId}-hint`} className="fa-draft-hint" role={warning ? 'alert' : undefined}>
        {warning || '草稿可随时修改，发布前不会通知家人'}
      </p>

      <section className="fa-scenes" aria-label="选择场景">
        <h2>从场景开始</h2>
        <div className="fps-scene-grid">
          {PLAN_SCENARIOS.map((scenario) => {
            const selected = category === scenario.id;
            const Icon = scenario.icon;
            return (
              <button
                key={scenario.id}
                type="button"
                className={`fps-scene-card${selected ? ' is-selected' : ''}`}
                aria-pressed={selected}
                onClick={() => {
                  if (!selected) setPrevious(sentence);
                  setCategory(scenario.id);
                  fill(scenario.phrase);
                }}
              >
                <span className={`fps-tile is-${scenario.tone}`} aria-hidden="true">
                  <Icon size={19} strokeWidth={2.1} />
                </span>
                <strong>{scenario.name}</strong>
                <small>{scenario.subtitle}</small>
              </button>
            );
          })}
        </div>
      </section>
    </form>
  );
}

function Dashboard() {
  const [data, reload, error] = useBoardAt(BASE);
  if (!data || error) return <Wait retry={reload} error={error} />;
  return (
    <DailyBoard
      data={data}
      reload={reload}
      composer={(day, close, formId) => <Composer day={day} onNavigate={close} formId={formId} />}
    />
  );
}

function Week() {
  const [data, reload, error] = useBoardAt(allPath);
  const [search, setSearch] = useSearchParams();
  const [scope, setScope] = useState<'day' | 'week'>('day');
  const focusDate = useRef('');
  const focused = useRef<HTMLButtonElement>(null);
  const today = cnDay();
  const current = search.get('day');
  const selected = validDay(current) ? current : today;
  const start = weekStart(selected);
  const dates = Array.from({ length: 7 }, (_, i) => shiftDay(start, i));
  const dayLabel = fullDate(selected);
  const pick = (key: string, focus = false) => {
    if (!validDay(key)) return;
    if (focus && key === selected) {
      focused.current?.focus({ preventScroll: true });
      return;
    }
    focusDate.current = focus ? key : '';
    setSearch({ day: key }, { replace: true });
  };
  useEffect(() => {
    if (focusDate.current === selected) {
      focusDate.current = '';
      focused.current?.focus({ preventScroll: true });
    }
  }, [selected]);
  const keyNav = (event: KeyboardEvent<HTMLButtonElement>) => {
    const moveBy: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
      Home: -weekdayIndex(selected),
      End: 6 - weekdayIndex(selected),
    };
    const step = moveBy[event.key];
    if (step === undefined) return;
    event.preventDefault();
    pick(shiftDay(selected, step), true);
  };
  if (!data || error) return <Wait retry={reload} error={error} />;
  const counts = new Map<string, number>();
  for (const plan of data.plans) {
    const key = planDate(plan.at);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const weekSet = new Set(dates);
  const weekEntries = data.plans
    .filter((p) => weekSet.has(planDate(p.at)))
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const entries = data.plans
    .filter((p) => planDate(p.at) === selected)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const shown = scope === 'day' ? entries : weekEntries;
  const earlier = shiftDay(selected, -7);
  const later = shiftDay(selected, 7);
  const canStart = !!prefillDay(selected);

  return (
    <div className="r-page fa-page fa-maple-page fa-maple-archive">
      <NavBar
        title="全部安排"
        compact
        right={
          <button className="fa-arch-today" type="button" onClick={() => pick(today)}>
            今天
          </button>
        }
      />
      <main className="r-scroll fa-wrap">
        <section className="fa-cal-card" aria-label="周视图">
          <div className="fa-cal-head">
            <button
              type="button"
              className="fa-cal-nav-btn"
              aria-label="上一周"
              disabled={!validDay(earlier)}
              onClick={() => pick(earlier)}
            >
              <ChevronLeft size={18} strokeWidth={2.2} aria-hidden />
            </button>
            <div className="fa-cal-range">
              <strong>
                {shortDate(start)} – {shortDate(dates[6])}
              </strong>
              <small>本周 {weekEntries.length} 项安排</small>
            </div>
            <button
              type="button"
              className="fa-cal-nav-btn"
              aria-label="下一周"
              disabled={!validDay(later)}
              onClick={() => pick(later)}
            >
              <ChevronRight size={18} strokeWidth={2.2} aria-hidden />
            </button>
          </div>
          <section aria-label="本周日期" className="fa-cal-strip">
            {dates.map((day, i) => {
              const count = counts.get(day) || 0;
              return (
                <button
                  key={day}
                  type="button"
                  className="fa-cal-day"
                  data-date={day}
                  data-plans={count ? count : undefined}
                  ref={day === selected ? focused : null}
                  tabIndex={day === selected ? 0 : -1}
                  aria-pressed={day === selected}
                  aria-current={day === today ? 'date' : undefined}
                  aria-label={`${fullDate(day)} · ${count} 条安排`}
                  onClick={() => {
                    pick(day);
                    setScope('day');
                  }}
                  onKeyDown={keyNav}
                >
                  <small>{weekNames[i]}</small>
                  <b>{Number(day.slice(8, 10))}</b>
                  <span className="fa-cal-dot" aria-hidden="true" />
                </button>
              );
            })}
          </section>
        </section>

        <BillsSlidingSeg
          ariaLabel="查看范围"
          value={scope}
          onChange={setScope}
          options={[
            { value: 'day', label: `当天 ${entries.length}` },
            { value: 'week', label: `本周全部 ${weekEntries.length}` },
          ]}
        />

        <section key={`${scope}:${selected}`} className="fa-arch-section fps-stage-in" aria-label="安排列表">
          <div className="fa-arch-sec-head">
            <h2>{scope === 'day' ? dayLabel : `${shortDate(start)} – ${shortDate(dates[6])} 全部`}</h2>
            <small>{shown.length ? `${shown.length} 项` : '空闲'}</small>
          </div>

          {shown.length ? (
            <PlanList data={data} plans={shown} />
          ) : (
            <div className="fa-arch-empty">
              <span className="fa-arch-empty-ic" aria-hidden="true">
                <CalendarClock size={22} strokeWidth={1.9} />
              </span>
              <strong>{scope === 'day' ? '这一天还没有安排' : '这一周还没有安排'}</strong>
              <small>{canStart ? '点击下方按钮，把选中的日期直接带入新草稿' : '过去的日期仅作回顾查看'}</small>
            </div>
          )}
        </section>

        <div className="fa-bottom fa-arch-bottom">
          <button className="r-btn ghost" type="button" onClick={reload}>
            <RefreshCcw size={16} aria-hidden /> 刷新
          </button>
          {canStart ? (
            <Link className="r-btn primary" to={`${BASE}/new?on=${selected}`}>
              <Plus size={17} aria-hidden /> 在这一天新建
            </Link>
          ) : (
            <Link className="r-btn primary" to={`${BASE}/`}>
              返回家庭规划
            </Link>
          )}
        </div>
      </main>
    </div>
  );
}
