import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Clock,
  CloudOff,
  DoorOpen,
  Lock,
  LogOut,
  PhoneCall,
  RefreshCw,
  UserCheck,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useId, useState } from 'react';
import { ApiError } from '../../../api/client';
import { Button, Empty, ErrorState, NavBar, Pill, Sk, Skeleton, useToast } from '../../../components';
import { when } from '../api';
import type { CareOutcomeCode, CareVisit } from '../careApi';
import {
  type DutyOutboxItem,
  type DutyVisitDetail,
  dutyOutbox,
  dutySession,
  getDutyDetail,
  getDutyQueue,
  isNetworkOfflineError,
  loginDutyStaff,
  transitionDutyVisit,
} from '../dutyApi';

const OUTCOME_OPTIONS: {
  code: CareOutcomeCode;
  title: string;
  desc: string;
  tone: 'green' | 'orange' | 'red';
}[] = [
  {
    code: 'safe',
    title: '已确认平安',
    desc: '敲门或当面确认长辈在家且状态正常',
    tone: 'green',
  },
  {
    code: 'no_answer',
    title: '无人应答／暂未核实',
    desc: '现场多次敲门暂无回应，回执家属继续联络确认',
    tone: 'orange',
  },
  {
    code: 'referred',
    title: '发现异常，已转应急',
    desc: '现场发现跌倒、呼救或身体明显不适，立即启动应急交接',
    tone: 'red',
  },
];

const OUTCOME_LABELS: Record<CareOutcomeCode, string> = {
  safe: '已确认平安',
  no_answer: '无人应答／暂未核实',
  referred: '发现异常，已转应急',
};

function DutyQueueSkeleton() {
  return (
    <Skeleton>
      {[0, 1, 2].map((i) => (
        <div key={i} className="eg-care-card eg-care-skeleton">
          <div className="eg-status-head">
            <Sk w="42%" h={20} r={6} />
            <Sk w={72} h={24} r={999} />
          </div>
          <Sk w="64%" h={16} r={6} />
        </div>
      ))}
    </Skeleton>
  );
}

function DutyDetailSkeleton() {
  return (
    <Skeleton>
      <div className="eg-care-card eg-care-skeleton">
        <Sk w="55%" h={24} r={8} />
        <Sk w="82%" h={18} r={6} />
        <Sk w="100%" h={48} r={12} />
      </div>
    </Skeleton>
  );
}

function DutyLoginCard({ onLoggedIn }: { onLoggedIn: () => void }) {
  const userId = useId();
  const passId = useId();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !username.trim() || !password) return;
    setBusy(true);
    setError('');
    try {
      await loginDutyStaff(username, password);
      onLoggedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : '值班登录失败，请检查账号密码');
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="eg-care-card eg-duty-login" onSubmit={submit}>
      <div className="eg-care-heading">
        <UserCheck size={22} aria-hidden="true" />
        <h2>物业移动值班登录</h2>
      </div>
      <p>值班员使用工号登录后，可在手机端接单、到门口打卡、提交核实回执；进入电梯或地库断网时支持自动暂存补录。</p>

      <label htmlFor={userId} className="eg-duty-field">
        <span>值班账号</span>
        <input
          id={userId}
          type="text"
          autoComplete="username"
          placeholder="请输入当班值班账号"
          value={username}
          disabled={busy}
          onChange={(e) => setUsername(e.target.value)}
          required
        />
      </label>

      <label htmlFor={passId} className="eg-duty-field">
        <span>登录密码</span>
        <input
          id={passId}
          type="password"
          autoComplete="current-password"
          placeholder="请输入值班密码"
          value={password}
          disabled={busy}
          onChange={(e) => setPassword(e.target.value)}
          required
        />
      </label>

      {error && (
        <p role="alert" className="eg-care-error">
          {error}
        </p>
      )}

      <Button type="submit" block loading={busy} disabled={!username.trim() || !password}>
        进入移动处置台
      </Button>
    </form>
  );
}

/** 合并本地断网待同步队列后的工单状态预览 */
function applyOutboxToVisit<T extends CareVisit>(visit: T, outbox: DutyOutboxItem[]): T {
  const mine = outbox.filter((item) => item.visitId === visit.id);
  if (mine.length === 0) return visit;
  const next = { ...visit };
  for (const item of mine) {
    next.state = item.state;
    next.backfilled = true;
    if (item.state === 'assigned') {
      next.label = '已接单（待同步）';
      next.accepted_at = next.accepted_at ?? item.reported_at;
    } else if (item.state === 'processing') {
      next.label = '已到场（待同步）';
      next.arrived_at = next.arrived_at ?? item.reported_at;
    } else if (item.state === 'done') {
      next.label = '已回执（待同步）';
      next.replied_at = next.replied_at ?? item.reported_at;
      if (item.outcome) {
        next.outcome_code = item.outcome;
        next.outcome = OUTCOME_LABELS[item.outcome];
      }
      if (item.handoff) next.handoff = item.handoff;
    }
  }
  return next;
}

/** FE-16：移动值班处置台（待办/已办切换 + 接单/到场大按钮 + 三类回执单选 + 转应急指引 + 断网自动补录条） */
export default function DutyPage() {
  const toast = useToast();
  const handoffId = useId();
  const [authed, setAuthed] = useState(() => Boolean(dutySession.getToken()));
  const [tab, setTab] = useState<'todo' | 'done'>('todo');
  const [queue, setQueue] = useState<CareVisit[] | null>(null);
  const [queueError, setQueueError] = useState('');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<DutyVisitDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [outcome, setOutcome] = useState<CareOutcomeCode>('safe');
  const [handoff, setHandoff] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState('');

  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine));
  const [outbox, setOutbox] = useState<DutyOutboxItem[]>(() => dutyOutbox.list());
  const [syncing, setSyncing] = useState(false);

  const loadQueue = useCallback(async () => {
    if (!dutySession.getToken()) {
      setAuthed(false);
      return;
    }
    setQueueError('');
    try {
      const items = await getDutyQueue();
      setQueue(items);
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 403 || err.status === 404)) {
        dutySession.clear();
        setAuthed(false);
        setQueue(null);
        setQueueError(err.status === 401 ? '' : err.message);
        return;
      }
      setQueueError(err instanceof Error ? err.message : '加载值班列表失败');
    }
  }, []);

  const loadDetail = useCallback(async (id: number) => {
    setSelectedId(id);
    setLoadingDetail(true);
    setDetailError('');
    setActionError('');
    try {
      const d = await getDutyDetail(id);
      setDetail(d);
      if (d.outcome_code) setOutcome(d.outcome_code);
      setHandoff(d.handoff || '');
    } catch (err) {
      if (!isNetworkOfflineError(err)) {
        setDetailError(err instanceof Error ? err.message : '读取工单详情失败');
      }
    } finally {
      setLoadingDetail(false);
    }
  }, []);

  const flushOutbox = useCallback(async () => {
    const pending = dutyOutbox.list();
    if (pending.length === 0 || syncing || !dutySession.getToken()) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    setSyncing(true);
    const remaining: DutyOutboxItem[] = [];
    let syncedCount = 0;

    for (let i = 0; i < pending.length; i += 1) {
      const item = pending[i];
      try {
        await transitionDutyVisit(item.visitId, item.state, item.outcome, item.handoff, item.reported_at);
        syncedCount += 1;
      } catch (err) {
        if (isNetworkOfflineError(err)) {
          remaining.push(...pending.slice(i));
          break;
        }
        // 409/400 说明服务端已流转或不可重复提交，移出队列并提示刷新
        if (!(err instanceof ApiError && (err.status === 409 || err.status === 404))) {
          toast(err instanceof Error ? err.message : '补录同步失败', 'err');
        }
      }
    }

    dutyOutbox.save(remaining);
    setOutbox(remaining);
    setSyncing(false);

    if (syncedCount > 0) {
      toast(`网络恢复，已按现场时间自动补录 ${syncedCount} 项记录`);
      await loadQueue();
      if (selectedId !== null) await loadDetail(selectedId);
    }
  }, [loadDetail, loadQueue, selectedId, syncing, toast]);

  useEffect(() => {
    if (authed) void loadQueue();
  }, [authed, loadQueue]);

  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      void flushOutbox();
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [flushOutbox]);

  const runTransition = async (nextState: 'assigned' | 'processing' | 'done') => {
    if (!detail || submitting) return;
    if (nextState === 'done' && outcome === 'referred' && !handoff.trim()) {
      setActionError('转入应急处置时，请简短填写应急交接去向（如：已拨打 120 并联系家属）');
      return;
    }

    setSubmitting(true);
    setActionError('');
    const reportedAt = new Date().toISOString();
    const cleanOutcome = nextState === 'done' ? outcome : undefined;
    const cleanHandoff = nextState === 'done' && outcome === 'referred' ? handoff.trim() : undefined;

    const queueOffline = () => {
      const nextOutbox = dutyOutbox.enqueue({
        id: `${detail.id}-${nextState}-${Date.now()}`,
        visitId: detail.id,
        visitNo: detail.no,
        state: nextState,
        outcome: cleanOutcome,
        handoff: cleanHandoff,
        reported_at: reportedAt,
      });
      setOutbox(nextOutbox);
      toast('当前弱网/离线，已记录现场打卡时间，恢复网络后自动补录');
    };

    if (!online) {
      queueOffline();
      setSubmitting(false);
      return;
    }

    try {
      await transitionDutyVisit(detail.id, nextState, cleanOutcome, cleanHandoff);
      toast(
        nextState === 'assigned'
          ? '已接单，请前往住户门口核实'
          : nextState === 'processing'
            ? '已记录到达门口时间'
            : '核实回执已提交并通知家属',
      );
      await loadDetail(detail.id);
      await loadQueue();
    } catch (err) {
      if (isNetworkOfflineError(err)) {
        setOnline(false);
        queueOffline();
      } else {
        setActionError(err instanceof Error ? err.message : '提交失败，请重试');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const mergedQueue = queue ? queue.map((v) => applyOutboxToVisit(v, outbox)) : null;
  const todoItems = mergedQueue?.filter((v) => v.state !== 'done') ?? [];
  const doneItems = mergedQueue?.filter((v) => v.state === 'done') ?? [];
  const activeList = tab === 'todo' ? todoItems : doneItems;
  const viewDetail = detail ? applyOutboxToVisit(detail, outbox) : null;

  return (
    <div className="r-page eg-page">
      <NavBar title="移动值班处置台" />
      <div className="r-scroll">
        <div className="eg-care">
          {(!online || outbox.length > 0) && (
            <div className="eg-offline-bar" role="status">
              <CloudOff size={20} aria-hidden="true" />
              <div>
                <strong>{!online ? '当前处于电梯/地库离线状态' : `有 ${outbox.length} 项现场打卡待同步`}</strong>
                <p>待同步，恢复网络后自动按现场时间补录（无需重复手工点击）</p>
              </div>
              {online && outbox.length > 0 && (
                <Button kind="ghost" loading={syncing} onClick={() => void flushOutbox()}>
                  立即补录
                </Button>
              )}
            </div>
          )}

          {!authed ? (
            <>
              {queueError && <p className="eg-care-demo">{queueError}</p>}
              <DutyLoginCard
                onLoggedIn={() => {
                  setAuthed(true);
                  void loadQueue();
                }}
              />
            </>
          ) : selectedId !== null ? (
            <>
              <div className="eg-checkin-header">
                <Button
                  kind="ghost"
                  onClick={() => {
                    setSelectedId(null);
                    setDetail(null);
                    setDetailError('');
                  }}
                >
                  <ArrowLeft size={17} aria-hidden="true" /> 返回列表
                </Button>
                <Button kind="ghost" onClick={() => void loadDetail(selectedId)} disabled={loadingDetail}>
                  <RefreshCw size={16} aria-hidden="true" /> 刷新工单
                </Button>
              </div>

              {detailError ? (
                <ErrorState message={detailError} onRetry={() => void loadDetail(selectedId)} />
              ) : loadingDetail && !viewDetail ? (
                <DutyDetailSkeleton />
              ) : viewDetail ? (
                <>
                  <section className="eg-care-card">
                    <div className="eg-status-head">
                      <div>
                        <small className="eg-duty-no">核实单 {viewDetail.no}</small>
                        <h2>
                          {viewDetail.house} · {viewDetail.elder}
                        </h2>
                      </div>
                      <Pill tone={viewDetail.state === 'done' ? 'green' : viewDetail.waiting ? 'orange' : 'blue'}>
                        {viewDetail.waiting ? '超时待接单' : viewDetail.label}
                      </Pill>
                    </div>

                    <p className="eg-privacy-note">
                      <Lock size={14} aria-hidden="true" />
                      隐私最小化隔离：本单仅提供房号、姓名与核实原因，已 100% 屏蔽长辈病历与用药记录
                    </p>

                    <div className="eg-duty-meta">
                      <div>
                        <strong>家属联络说明</strong>
                        {viewDetail.explanations.length > 0 ? (
                          <ul className="eg-duty-notes">
                            {viewDetail.explanations.map((line) => (
                              <li key={line}>{line}</li>
                            ))}
                          </ul>
                        ) : (
                          <p>家属请求上门敲门确认平安</p>
                        )}
                      </div>

                      {viewDetail.callback && (
                        <a className="r-btn ghost block" href={`tel:${viewDetail.callback}`}>
                          <PhoneCall size={18} aria-hidden="true" /> 回拨申请人（{viewDetail.callback}）
                        </a>
                      )}
                    </div>
                  </section>

                  {viewDetail.state === 'pending' && (
                    <section className="eg-care-card">
                      <h2>第一步：确认接单出发</h2>
                      <p>接单后将同步告知家属您正前往住户门口。</p>
                      {actionError && (
                        <p role="alert" className="eg-care-error">
                          {actionError}
                        </p>
                      )}
                      <Button block loading={submitting} onClick={() => void runTransition('assigned')}>
                        <DoorOpen size={20} aria-hidden="true" /> 立即接单出发
                      </Button>
                    </section>
                  )}

                  {viewDetail.state === 'assigned' && (
                    <section className="eg-care-card">
                      <h2>第二步：到达门口打卡</h2>
                      <p>即使楼道、电梯信号弱也可直接点击，系统会记录现场到达时间并在联网后自动补录。</p>
                      {actionError && (
                        <p role="alert" className="eg-care-error">
                          {actionError}
                        </p>
                      )}
                      <Button block loading={submitting} onClick={() => void runTransition('processing')}>
                        <CheckCircle2 size={20} aria-hidden="true" /> 我已到达门口
                      </Button>
                    </section>
                  )}

                  {viewDetail.state === 'processing' && (
                    <section className="eg-care-card">
                      <h2>第三步：选择敲门核实回执</h2>
                      <fieldset className="eg-duty-radios" aria-label="核实回执结果">
                        {OUTCOME_OPTIONS.map((opt) => {
                          const checked = outcome === opt.code;
                          return (
                            <button
                              key={opt.code}
                              type="button"
                              aria-pressed={checked}
                              disabled={submitting}
                              className={`eg-duty-radio ${opt.tone}${checked ? ' on' : ''}`}
                              onClick={() => {
                                setOutcome(opt.code);
                                setActionError('');
                              }}
                            >
                              <span className={`ap-check-dot${checked ? ' on' : ''}`} aria-hidden="true">
                                <CheckCircle2 size={14} strokeWidth={2.8} />
                              </span>
                              <div>
                                <strong>{opt.title}</strong>
                                <small>{opt.desc}</small>
                              </div>
                            </button>
                          );
                        })}
                      </fieldset>

                      {outcome === 'referred' && (
                        <div className="eg-emergency-guide">
                          <div className="eg-outcome-head">
                            <AlertTriangle size={22} aria-hidden="true" />
                            <strong>发现异常转应急 · 现场处置指引</strong>
                          </div>
                          <ol className="eg-guide-steps">
                            <li>若长辈跌倒、意识不清或呼救危急，请第一时间拨打 120 急救电话；</li>
                            <li>立即上报物业总值班室，并电话联系家属赶往现场交接；</li>
                            <li>下方仅填写应急交接去向（切勿记录具体疾病名称或隐私病史）。</li>
                          </ol>
                          <a className="r-btn danger block" href="tel:120">
                            <PhoneCall size={18} aria-hidden="true" /> 立即拨打 120 急救
                          </a>
                          <label htmlFor={handoffId} className="eg-duty-field">
                            <span>应急交接去向（必填）</span>
                            <textarea
                              id={handoffId}
                              rows={2}
                              maxLength={120}
                              placeholder="例如：已拨打 120 急救并电话通知家属赶往现场"
                              value={handoff}
                              disabled={submitting}
                              onChange={(e) => setHandoff(e.target.value)}
                            />
                          </label>
                        </div>
                      )}

                      {actionError && (
                        <p role="alert" className="eg-care-error">
                          {actionError}
                        </p>
                      )}

                      <Button block loading={submitting} onClick={() => void runTransition('done')}>
                        提交核实回执
                      </Button>
                    </section>
                  )}

                  {viewDetail.state === 'done' && (
                    <section className={`eg-care-card eg-outcome-card ${viewDetail.outcome_code ?? 'safe'}`}>
                      <div className="eg-outcome-head">
                        <CheckCircle2 size={24} aria-hidden="true" />
                        <div>
                          <small>本单已办结</small>
                          <h2>{viewDetail.outcome ?? viewDetail.label}</h2>
                        </div>
                      </div>
                      {viewDetail.handoff && <p>应急交接说明：{viewDetail.handoff}</p>}
                    </section>
                  )}
                </>
              ) : null}
            </>
          ) : (
            <>
              <div className="eg-checkin-header">
                <div>
                  <h2>{dutySession.getName()}</h2>
                  <p className="eg-header-sub">敲门核实工单实时队列</p>
                </div>
                <div className="eg-care-people">
                  <Button kind="ghost" onClick={() => void loadQueue()}>
                    <RefreshCw size={16} aria-hidden="true" /> 刷新
                  </Button>
                  <Button
                    kind="ghost"
                    onClick={() => {
                      dutySession.clear();
                      setAuthed(false);
                      setQueue(null);
                    }}
                  >
                    <LogOut size={16} aria-hidden="true" /> 退出
                  </Button>
                </div>
              </div>

              <div className="eg-duty-tabs" role="tablist" aria-label="工单状态筛选">
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'todo'}
                  className={tab === 'todo' ? 'on' : ''}
                  onClick={() => setTab('todo')}
                >
                  待处置（{todoItems.length}）
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={tab === 'done'}
                  className={tab === 'done' ? 'on' : ''}
                  onClick={() => setTab('done')}
                >
                  已办结（{doneItems.length}）
                </button>
              </div>

              {queueError ? (
                <ErrorState message={queueError} onRetry={() => void loadQueue()} />
              ) : !mergedQueue ? (
                <DutyQueueSkeleton />
              ) : activeList.length === 0 ? (
                <Empty>
                  <b>{tab === 'todo' ? '当前暂无待处置核实单' : '暂无已办结记录'}</b>
                  <p>{tab === 'todo' ? '有新的敲门核实请求时会在此显示。' : '完成回执的工单会归档在此。'}</p>
                </Empty>
              ) : (
                <div className="eg-duty-list">
                  {activeList.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="eg-care-card eg-duty-item"
                      onClick={() => void loadDetail(item.id)}
                    >
                      <div className="eg-status-head">
                        <div className="eg-care-heading">
                          {item.waiting ? (
                            <Clock size={20} aria-hidden="true" />
                          ) : (
                            <ClipboardList size={20} aria-hidden="true" />
                          )}
                          <strong>{item.no}</strong>
                        </div>
                        <Pill tone={item.state === 'done' ? 'green' : item.waiting ? 'orange' : 'blue'}>
                          {item.waiting ? '超时待接单' : (item.outcome ?? item.label)}
                        </Pill>
                      </div>
                      <p className="eg-status-sub">
                        发起时间 · {when(item.created_at)}
                        {item.replied_at ? ` · 回执于 ${when(item.replied_at)}` : ''}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
