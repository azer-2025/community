import {
  AlertCircle,
  ArrowRight,
  CalendarClock,
  Check,
  ChevronRight,
  Clock3,
  ListChecks,
  RefreshCcw,
  Sparkles,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { AppleDisclosure, Button, ErrorState, useLoad } from '../../../components';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
import { type DateField, DateFieldButton, DateTimeEditor, MemberField } from '../ActionControls';
import ActionSheet from '../ActionSheet';
import {
  type Action,
  action,
  type Context,
  detail,
  inputTime,
  memberName,
  type Plan,
  requestId,
  showTime,
  statusName,
  suggest,
  type Task,
  taskStatus,
  wireTime,
} from '../action-api';
import { BASE } from '../api';
import { FamilyPlanSkeleton } from '../FamilyPlanSkeleton';
import { LinkedMeal } from '../MealPanel';
import { LinkedServicesCard, resolvePlanMeta, SCENARIO_MAP, savePlanMeta } from '../scenarios';

const eventName: Record<string, string> = {
  create: '发布行动单',
  meal: '确认本餐菜单',
  manual_meal: '补充手填菜单',
  cook: '本人确认已做好',
  created: '发布行动单',
  accept: '接受任务',
  decline: '暂不能接',
  done: '完成任务',
  reassign: '确认新分工',
  close: '确认办成',
  cancel: '取消计划',
  purchase: '更新采购',
  reschedule: '提议改时间',
  move: '改期',
  invite: '新增邀请',
  invited: '新增邀请',
};
type Panel = { kind: 'close' | 'cancel' | 'move' } | { kind: 'decline' | 'reschedule' | 'adjust'; task: Task };

export default function PlanDetail({ id, data, sample }: { id: string; data: Context; sample?: Plan }) {
  const [loaded, reload, failed] = useLoad(() => (sample ? Promise.resolve(sample) : detail(id)), [id, sample]);
  const [last, setLast] = useState<Plan>();
  const plan = sample ?? (last && (!loaded || last.revision > loaded.revision) ? last : loaded);
  const [query] = useSearchParams();
  const focusTask = sample ? '' : query.get('task') || '';
  const taskTarget = useRef<HTMLElement | null>(null);
  const [panel, setPanel] = useState<Panel>();
  const [dateField, setDateField] = useState<DateField>();
  const dateReturnTarget = useRef<string | undefined>(undefined);
  const [shopping, setShopping] = useState(false);
  const triggerRef = useRef<HTMLElement | null>(null);
  const returnFocus = () => triggerRef.current;
  const captureFocus = () => {
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  };
  const [assignee, setAssignee] = useState(data.me_id);
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [advice, setAdvice] = useState('');
  const [error, setError] = useState('');
  const [noLongerAccessible, setNoLongerAccessible] = useState(false);
  const [busy, setBusy] = useState('');
  const [metaOverride, setMetaOverride] = useState<Record<string, string[]>>({});
  const attempt = useRef<{ fingerprint: string; key: string; plan?: Plan }>({ fingerprint: '', key: '' });
  const panelRevision = useRef<number | undefined>(undefined);
  const lock = useRef(false);
  useEffect(() => {
    if (sample) return;
    const refresh = () => {
      if (
        document.visibilityState === 'visible' &&
        !lock.current &&
        window.location.pathname.endsWith(`/action/${encodeURIComponent(id)}`)
      )
        reload();
    };
    // 导航栈可能保留这份详情，记账更新主库但不增加分工修订，不能只等定时刷新。
    const receipt = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === id) reload();
    };
    window.addEventListener('family-receipt-confirmed', receipt);
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    const interval = window.setInterval(refresh, 20000);
    return () => {
      window.removeEventListener('family-receipt-confirmed', receipt);
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
      window.clearInterval(interval);
    };
  }, [reload, sample, id]);

  const focusedTask = plan?.tasks.find((task) => task.id === focusTask)?.id || '';
  useEffect(() => {
    const item = taskTarget.current;
    if (!focusedTask || !item) return;
    const frame = requestAnimationFrame(() => {
      item.focus({ preventScroll: true });
      item.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
    return () => cancelAnimationFrame(frame);
  }, [focusedTask]);

  if (failed || noLongerAccessible || !plan)
    return (
      <div className="r-page bl-page fa-page fa-maple-page">
        <BillsHeader title="安排详情" />
        <main className="r-scroll fa-wrap">
          {failed || noLongerAccessible ? (
            <ErrorState
              message={failed || '这项行动单已不再向当前账号开放。'}
              onRetry={() => {
                setNoLongerAccessible(false);
                reload();
              }}
            />
          ) : (
            <FamilyPlanSkeleton variant="detail" />
          )}
        </main>
      </div>
    );
  const owner = !sample && plan.owner_id === data.me_id;
  const open = !sample && (plan.status === 'active' || plan.status === 'ready');
  const meta = resolvePlanMeta(plan);
  const serviceIds = metaOverride[plan.id] ?? meta.serviceIds;
  const scenarioDef = SCENARIO_MAP[meta.category];
  const HeroIcon = scenarioDef.icon;
  const isMeal = meta.category === 'meal' || Boolean(plan.meal || plan.dishes.length > 0);
  const noun = isMeal ? '聚餐' : '安排';
  const listNoun = isMeal ? '采购清单' : '准备清单';
  const boughtWord = isMeal ? '已买' : '已备';
  const canPurchase =
    open && (owner || (plan.tasks[0]?.status === 'accepted' && plan.tasks[0]?.assignee_id === data.me_id));
  const openPanel = (next: Panel) => {
    dateReturnTarget.current = undefined;
    captureFocus();
    panelRevision.current = plan.revision;
    setPanel(next);
    setAdvice('');
    setError('');
    setNote('');
    if ('task' in next) {
      setAssignee(next.task.available === false || next.task.assignee_id === 0 ? data.me_id : next.task.assignee_id);
      setDue(inputTime(next.task.due));
    } else setDue(inputTime(plan.at));
  };
  const perform = async (change: Action) => {
    if (sample || lock.current) return;
    lock.current = true;
    setError('');
    const fingerprint = JSON.stringify([plan.id, change]);
    if (attempt.current.fingerprint !== fingerprint) attempt.current = { fingerprint, key: requestId(), plan };
    setBusy(change.type);
    try {
      setLast(await action(attempt.current.plan ?? plan, change, attempt.current.key));
      attempt.current = { fingerprint: '', key: '' };
      if (change.type !== 'purchase') setPanel(undefined);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        attempt.current = { fingerprint: '', key: '' };
        setPanel(undefined);
        setError('行动单已更新，请刷新后的状态重试，旧邀请不会被确认。');
        reload();
      } else if (e instanceof ApiError && [401, 403, 404].includes(e.status)) {
        setNoLongerAccessible(true);
        setShopping(false);
        setLast(undefined);
        setPanel(undefined);
        reload();
      } else setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy('');
    }
  };
  const ai = async (task: Task) => {
    if (sample || lock.current) return;
    lock.current = true;
    setError('');
    setBusy('ai');
    setAdvice('');
    try {
      const recommendation = await suggest({
        prompt:
          '请只考虑一项暂不能接的家庭任务和已确认的聚餐时间，给一个不改变其他任务的替代完成时间。不知道家人可用时段，不得假设。',
        task_title: task.title,
        at: plan.at,
        people: plan.people,
        mode: 'adjust',
      });
      setAdvice(recommendation.advice || '请核对建议的截止时间及新负责人的可用时段。');
      const proposed = recommendation.tasks[0]?.due;
      if (proposed && Date.parse(proposed) > Date.now() && Date.parse(proposed) <= Date.parse(plan.at))
        setDue(inputTime(proposed));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy('');
    }
  };
  const confirmPanel = () => {
    if (!panel) return;
    if (plan.revision !== panelRevision.current) {
      setPanel(undefined);
      setError('行动单已更新。请重新查看当前安排后再提交。');
      return;
    }
    if (panel.kind === 'close' || panel.kind === 'cancel') {
      void perform({ type: panel.kind });
      return;
    }
    if (panel.kind === 'move') {
      if (!wireTime(due) || Date.parse(wireTime(due)) <= Date.now()) {
        setError('请选择未来时间。');
        return;
      }
      void perform({ type: 'move', at: wireTime(due) });
      return;
    }
    if (panel.kind === 'adjust') {
      if (
        !wireTime(due) ||
        Date.parse(wireTime(due)) <= Date.now() ||
        Date.parse(wireTime(due)) > Date.parse(plan.at)
      ) {
        setError(`请填写有效的任务截止时间，且不要晚于${noun}时间。`);
        return;
      }
      void perform({ type: 'reassign', task_id: panel.task.id, due: wireTime(due), assignee_id: assignee });
      return;
    }
    if (!('task' in panel)) return;
    if (!note.trim() && panel.kind === 'reschedule') {
      setError('请填写你建议的时间，方便发起人处理。');
      return;
    }
    void perform({ type: panel.kind, task_id: panel.task.id, note: note.trim() });
  };

  const closePanel = () => {
    setPanel(undefined);
    setError('');
  };
  const closeDate = () => {
    dateReturnTarget.current = dateField?.label;
    setDateField(undefined);
  };
  const panelTitle =
    panel?.kind === 'adjust'
      ? '核对调整差异'
      : panel?.kind === 'close'
        ? `${noun}已经办成？`
        : panel?.kind === 'cancel'
          ? '取消这份行动单？'
          : panel?.kind === 'move'
            ? '改期'
            : panel?.kind === 'reschedule'
              ? '你建议改到什么时候？'
              : '暂不能接这项任务？';
  return (
    <>
      <div className="r-page bl-page fa-page fa-maple-page" inert={!!panel || shopping}>
        <BillsHeader title="安排详情" />
        <main className="r-scroll fa-wrap">
          {sample && (
            <div>
              <p className="fa-message">
                <b>测试样例 · 只读</b>
                <br />
                这是虚构家庭的行动单，不是你的记录。
              </p>
              <Link className="fa-text-link" to={`${BASE}/samples/`}>
                返回全部样例
              </Link>
            </div>
          )}
          <section className="fps-detail-hero">
            <div className="fps-detail-av fps-pop-in">
              <span className={`fps-tile is-${scenarioDef.tone}`} aria-hidden="true">
                <HeroIcon size={32} strokeWidth={2} />
              </span>
              <span
                className={`fps-detail-badge${plan.status === 'closed' ? ' is-done' : plan.status === 'cancelled' ? ' is-cancelled' : ''}`}
                aria-hidden="true"
              >
                {plan.status === 'closed' ? (
                  <Check size={13} strokeWidth={3} />
                ) : (
                  <CalendarClock size={12} strokeWidth={2.4} />
                )}
              </span>
            </div>
            <p
              className={`fps-detail-status${plan.status === 'closed' ? ' is-done' : plan.status === 'cancelled' ? ' is-cancelled' : ''}`}
            >
              {statusName[plan.status]}
            </p>
            <h2>{plan.title}</h2>
            <p className="fps-detail-meta">
              {showTime(plan.at)} · {plan.people} 人 · {memberName(data, plan.owner_id)}发起
            </p>
            <span className="fps-cat-chip">{scenarioDef.name}</span>
          </section>
          {!sample && isMeal && (
            <LinkedMeal
              key={plan.revision}
              plan={plan}
              me={data.me_id}
              busy={!!busy}
              perform={perform}
              canPurchase={canPurchase}
            />
          )}
          <div className="fa-section-title">
            <h2>分工与回应</h2>
            {!sample && (
              <button className="fa-plain" type="button" onClick={reload} disabled={!!busy}>
                <RefreshCcw size={14} aria-hidden /> 刷新
              </button>
            )}
          </div>
          <section className="fa-task-stack">
            {plan.tasks.map((t, i) => {
              const mine = t.assignee_id === data.me_id;
              const isDone = t.status === 'done';
              const waitingForCook =
                plan.meal && t.id === plan.cook_task_id && (plan.cooked?.length ?? 0) < plan.dishes.length;
              const overdue = open && !isDone && Date.parse(t.due) < Date.now();
              const canQuickDone =
                open &&
                mine &&
                t.status === 'accepted' &&
                !waitingForCook &&
                !(i === 0 && plan.bought.length < plan.shopping.length);
              const statusTone = isDone
                ? 'is-done'
                : overdue
                  ? 'is-overdue'
                  : t.status === 'accepted'
                    ? 'is-active'
                    : 'is-pending';
              return (
                <article
                  className={`fa-task fa-task-v2${isDone ? ' is-done' : ''}${overdue ? ' is-overdue' : ''}${t.id === focusTask ? ' fpb-detail-target' : ''}`}
                  key={t.id}
                  ref={t.id === focusTask ? taskTarget : undefined}
                  tabIndex={t.id === focusTask ? -1 : undefined}
                  style={{ animationDelay: `${i * 55}ms` }}
                >
                  <div className="fa-tv2-top">
                    <button
                      type="button"
                      className={`fa-tv2-orb ${statusTone}`}
                      aria-label={isDone ? '已完成' : canQuickDone ? '标记完成' : taskStatus[t.status]}
                      disabled={!!busy || !canQuickDone}
                      onClick={() => canQuickDone && void perform({ type: 'done', task_id: t.id })}
                    >
                      {isDone ? <Check size={14} strokeWidth={3} aria-hidden /> : <span className="fa-tv2-dot" />}
                    </button>
                    <div className="fa-tv2-main">
                      <div className="fa-tv2-head">
                        <b>{t.title}</b>
                        <span className={`fa-tv2-pill ${statusTone}`}>
                          {isDone && <Check size={11} strokeWidth={2.8} aria-hidden />}
                          {overdue ? '已超时' : taskStatus[t.status]}
                        </span>
                      </div>
                      <div className="fa-tv2-meta">
                        <span className="fa-tv2-who">
                          <i className="fa-tv2-av" data-tone={1 + (t.assignee_id % 5)} aria-hidden>
                            {memberName(data, t.assignee_id).slice(0, 1)}
                          </i>
                          {memberName(data, t.assignee_id)}
                        </span>
                        <span className={`fa-tv2-due${overdue ? ' is-overdue' : ''}`}>
                          <Clock3 size={12} strokeWidth={2.2} aria-hidden />
                          {showTime(t.due)} 前
                        </span>
                        {i === 0 && plan.shopping.length > 0 && (
                          <span className="fa-tv2-role">{isMeal ? '采购负责人' : '清单负责人'}</span>
                        )}
                      </div>
                    </div>
                  </div>
                  {overdue && (
                    <p className="fa-tv2-alert is-danger">
                      <AlertCircle size={13} strokeWidth={2.2} aria-hidden />
                      <span>已过截止时间，尚未完成。未接单任务可提议改时间。</span>
                    </p>
                  )}
                  {t.available === false && (
                    <p className="fa-tv2-alert is-warn">
                      <AlertCircle size={13} strokeWidth={2.2} aria-hidden />
                      <span>原负责人已不可用，请重新分工。</span>
                    </p>
                  )}
                  {t.note && <p className="fa-tv2-alert">{t.note}</p>}
                  {open && t.status === 'accepted' && mine && waitingForCook && (
                    <p className="fa-tv2-alert is-warn">请在本餐菜单逐道勾选做好，查看做法不算完成。</p>
                  )}
                  {open && t.status === 'accepted' && mine && i === 0 && plan.bought.length < plan.shopping.length && (
                    <p className="fa-tv2-alert is-warn">
                      先在下方{listNoun}勾完{boughtWord}。
                    </p>
                  )}
                  {open && !isDone && (
                    <div className="fa-tv2-actions">
                      {mine && t.status === 'pending' && !overdue && (
                        <button
                          type="button"
                          className="fa-tv2-btn is-primary"
                          disabled={!!busy}
                          onClick={() => void perform({ type: 'accept', task_id: t.id })}
                        >
                          <Check size={15} strokeWidth={2.4} aria-hidden />
                          接受任务
                        </button>
                      )}
                      {mine && t.status === 'accepted' && (
                        <button
                          type="button"
                          className="fa-tv2-btn is-primary"
                          disabled={!!busy || waitingForCook || (i === 0 && plan.bought.length < plan.shopping.length)}
                          onClick={() => void perform({ type: 'done', task_id: t.id })}
                        >
                          <Check size={15} strokeWidth={2.4} aria-hidden />
                          标记完成
                        </button>
                      )}
                      {mine && (t.status === 'pending' || t.status === 'accepted') && !owner && (
                        <>
                          <button
                            type="button"
                            className="fa-tv2-btn is-glass"
                            disabled={!!busy}
                            onClick={() => openPanel({ kind: 'decline', task: t })}
                          >
                            暂不能接
                          </button>
                          <button
                            type="button"
                            className="fa-tv2-btn is-glass"
                            disabled={!!busy}
                            onClick={() => openPanel({ kind: 'reschedule', task: t })}
                          >
                            提议改时间
                          </button>
                        </>
                      )}
                      {owner && (
                        <button
                          type="button"
                          className="fa-tv2-btn is-glass"
                          disabled={!!busy}
                          onClick={() => openPanel({ kind: 'adjust', task: t })}
                        >
                          查看调整
                        </button>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </section>
          {!panel && !shopping && error && (
            <p className="fa-message fa-error" role="alert">
              {error}
            </p>
          )}
          <LinkedServicesCard
            editable={!sample}
            serviceIds={serviceIds}
            onChange={(next) => {
              setMetaOverride((prev) => ({ ...prev, [plan.id]: next }));
              savePlanMeta(plan.id, { category: meta.category, serviceIds: next });
            }}
            ctx={{ planId: plan.id, title: plan.title, at: plan.at, people: plan.people, category: meta.category }}
          />
          <section className="fa-utility" aria-label={isMeal ? '菜单和记录' : '清单和记录'}>
            {(plan.dishes.length > 0 || plan.shopping.length > 0) && (
              <button
                className="fa-row"
                type="button"
                aria-haspopup="dialog"
                onClick={() => {
                  captureFocus();
                  setError('');
                  setShopping(true);
                }}
              >
                <span className="fa-icon">
                  <ListChecks size={19} aria-hidden />
                </span>
                <span className="fa-row-copy">
                  <b>
                    {isMeal ? '菜单与采购' : '准备清单'} · {plan.bought.length}/{plan.shopping.length}
                  </b>
                  <small>{sample ? `查看示例${listNoun}进度` : `查看并勾选${boughtWord}`}</small>
                </span>
                <ChevronRight size={15} aria-hidden />
              </button>
            )}
            <AppleDisclosure title="站内回应记录" badge={`${plan.events.length} 条`}>
              <p className="fa-hint">只有家人主动回应后才算接受或拒绝。改期和拒绝的留言仅本人及发起人可见。</p>
              {plan.events.map((event) => (
                <p
                  className="fa-event"
                  key={JSON.stringify([event.at, event.by, event.type, event.task_id, event.note])}
                >
                  <b>
                    {memberName(data, event.by)} · {eventName[event.type] || '更新行动单'}
                  </b>
                  <small>
                    {showTime(event.at)}
                    {event.note ? ` · ${event.note}` : ''}
                  </small>
                </p>
              ))}
            </AppleDisclosure>
          </section>
          {!open && owner && (
            <Link className="fa-text-link" to={`${BASE}/new?from=${encodeURIComponent(plan.id)}`}>
              复用这份行动单 <ChevronRight size={15} aria-hidden />
            </Link>
          )}
          {owner && open && (
            <div className="fa-bottom">
              <Button kind="ghost" disabled={!!busy} onClick={() => openPanel({ kind: 'cancel' })}>
                取消计划
              </Button>
              <Button kind="ghost" disabled={!!busy} onClick={() => openPanel({ kind: 'move' })}>
                改期
              </Button>
              {plan.status === 'ready' && (
                <Button
                  disabled={!!busy || (!!plan.meal && !!plan.missing?.length)}
                  onClick={() => openPanel({ kind: 'close' })}
                >
                  确认结果
                </Button>
              )}
            </div>
          )}
        </main>
      </div>
      {panel && dateField && (
        <ActionSheet
          key="action-time"
          title={dateField.label}
          returnFocus={() => dateField.trigger}
          onClose={closeDate}
        >
          <DateTimeEditor field={dateField} onBack={closeDate} />
        </ActionSheet>
      )}
      {panel && !dateField && (
        <ActionSheet
          key="action-confirmation"
          title={panelTitle}
          initialFocusLabel={dateReturnTarget.current}
          busy={!!busy}
          returnFocus={returnFocus}
          onClose={closePanel}
          footer={
            <div className="fa-inline">
              <Button
                kind="ghost"
                onClick={() => {
                  closePanel();
                }}
                disabled={!!busy}
              >
                返回
              </Button>
              <Button onClick={confirmPanel} loading={!!busy && busy !== 'ai'} disabled={!!busy}>
                {panel.kind === 'adjust'
                  ? '确认调整'
                  : panel.kind === 'close'
                    ? '确认办成'
                    : panel.kind === 'cancel'
                      ? '确认取消'
                      : panel.kind === 'move'
                        ? '确认改期'
                        : '发送回应'}
              </Button>
            </div>
          }
        >
          <section className="fa-form">
            {panel.kind === 'adjust' && (
              <>
                <p>{panel.task.title}</p>
                <div className="fa-diff">
                  <span>
                    原安排：{memberName(data, panel.task.assignee_id)} · {showTime(panel.task.due)}
                  </span>
                  <ArrowRight size={15} aria-hidden />
                  <span>
                    新安排：{memberName(data, assignee)} · {showTime(wireTime(due))}
                  </span>
                </div>
                <MemberField label="负责人" value={assignee} change={setAssignee} data={data} />
                <DateFieldButton
                  label="新的截止时间（北京时间）"
                  value={due}
                  max={inputTime(plan.at)}
                  select={setDue}
                  onOpen={setDateField}
                  disabled={!!busy}
                />
                <Button kind="ghost" loading={busy === 'ai'} disabled={!!busy} onClick={() => void ai(panel.task)}>
                  <Sparkles size={17} aria-hidden /> AI 建议
                </Button>
                <p className="fa-hint">
                  只给 AI
                  这项任务、聚餐时间与人数，不共享家人回应。建议不等于家人有空；确认后仅重发这一项邀请，已买、已做不变。
                </p>
                {advice && (
                  <p className="fa-message" role="status">
                    {advice}
                  </p>
                )}
              </>
            )}
            {panel.kind === 'move' && (
              <>
                <DateFieldButton
                  label={`新的${noun}时间（北京时间）`}
                  value={due}
                  select={setDue}
                  onOpen={setDateField}
                  disabled={!!busy}
                />
                <p className="fa-hint">仅顺延未完成任务；变化后的邀请由负责人重新确认。</p>
              </>
            )}
            {(panel.kind === 'decline' || panel.kind === 'reschedule') && (
              <label>
                {panel.kind === 'reschedule' ? '建议时间与说明' : '给发起人留句话（可选）'}
                <textarea maxLength={240} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
            )}
            {panel.kind === 'close' && <p>完成任务不代表{noun}已发生。确认实际办成后才归档。</p>}
            {panel.kind === 'cancel' && <p>旧邀请不再有效，已完成记录仍保留。</p>}

            {error && (
              <p className="fa-message fa-error" role="alert">
                {error}
              </p>
            )}
          </section>
        </ActionSheet>
      )}
      {shopping && (
        <ActionSheet
          title={isMeal ? '菜单与采购' : '准备清单'}
          subtitle={`${plan.bought.length}/${plan.shopping.length} 项${boughtWord}`}
          busy={!!busy}
          returnFocus={returnFocus}
          onClose={() => {
            setShopping(false);
            setError('');
          }}
        >
          {plan.dishes.length > 0 && <p className="fa-hint">{plan.dishes.join('、')}</p>}
          {plan.shopping.map((item) => (
            <div className="fa-purchase" key={item}>
              <span>{item}</span>
              {plan.bought.includes(item) ? (
                <span className="fa-tag done">
                  <Check size={14} aria-hidden /> {boughtWord}
                </span>
              ) : canPurchase ? (
                <button
                  type="button"
                  className="fa-buy-btn"
                  onClick={() => void perform({ type: 'purchase', item })}
                  disabled={!!busy}
                >
                  标记{boughtWord}
                </button>
              ) : (
                <span className="fa-tag">{isMeal ? '待买' : '待备'}</span>
              )}
            </div>
          ))}
          {isMeal && (
            <Link className="fa-text-link" to="/s/recipes/">
              打开智能菜谱 <ChevronRight size={15} aria-hidden />
            </Link>
          )}

          {error && (
            <p className="fa-message fa-error" role="alert">
              {error}
            </p>
          )}
        </ActionSheet>
      )}
    </>
  );
}
