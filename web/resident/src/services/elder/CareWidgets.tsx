import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BellRing,
  CalendarClock,
  CheckCircle2,
  DoorOpen,
  HeartHandshake,
  Lock,
  Pill as PillIcon,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { type FormEvent, useEffect, useId, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ApiError } from '../../api/client';
import { Button, Pill, useToast } from '../../components';
import { type FamilyCheckin, sendCheckinReminder } from '../bind/familyApi';
import { when } from './api';
import {
  askVisit,
  CARE_PATH,
  type CareCheckin,
  type CareHomeData,
  type CarePerson,
  type CareSummaryBrief,
  type CareVisit,
} from './careApi';

const NOTE_MAX = 120;
const DEFAULT_COOLDOWN_SEC = 60;
const QUICK_REASONS = ['多次电话未接', '超时未报平安', '语音留言未回', '邻居反映未见出门'] as const;

function formatCountdown(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${s} 秒`;
}

/** 生成本地兜底温和简报（当后端尚未返回 summary_brief 时，纯浏览器结构化拼接，零公网请求） */
export function buildFallbackBrief(
  elderName: string,
  reportedToday: boolean,
  lastAt: string | null,
  away: boolean,
  care?: CareHomeData | null,
): CareSummaryBrief {
  if (away) {
    return {
      text: `${elderName}当前处于外出暂停报平安期间，系统已开启免打扰，紧急呼救照常守护。`,
      local_compute: false,
      updated_at: null,
    };
  }
  const parts: string[] = [];
  if (reportedToday) {
    parts.push(`${elderName}今天${lastAt ? ` ${when(lastAt)} ` : ''}已报平安`);
  } else {
    parts.push(`${elderName}今天还未报平安，您可以温和发一条问候提醒`);
  }
  if (care?.medication) {
    parts.push(`今日服药已完成 ${care.medication.completed}/${care.medication.total} 次`);
  }
  if (care?.chronic_summary && care.chronic_summary.level !== 'empty') {
    parts.push(care.chronic_summary.label);
  }
  if (care?.security_summary) {
    parts.push(care.security_summary.label);
  }
  if (reportedToday && parts.length === 1) {
    parts.push('各项已授权状态平稳，请放心');
  }
  return {
    text: `${parts.join('，')}。`,
    local_compute: false,
    updated_at: null,
  };
}

/** FE-11：顶部今日平安温和简报卡 + 社区本地算力可信标签 */
export function LocalBriefCard({ elderName, brief }: { elderName: string; brief: CareSummaryBrief }) {
  return (
    <section className="eg-care-card eg-brief-card" aria-label={`${elderName}今日平安简报`}>
      <div className="eg-brief-top">
        <span className="eg-local-badge">
          {brief.local_compute ? <Sparkles size={15} aria-hidden="true" /> : <Lock size={15} aria-hidden="true" />}
          {brief.local_compute ? '社区本地算力合成 · 数据不出院墙' : '院内本地汇总 · 数据不出院墙'}
        </span>
        {brief.updated_at && <small>{when(brief.updated_at)} 更新</small>}
      </div>
      <p className="eg-brief-text">{brief.text}</p>
    </section>
  );
}

/** FE-13：提醒父母报平安按钮 + 冷却倒计时禁用态 + 外出暂停自动隐藏 */
export function RemindCheckinControl({
  invitationId,
  reportedToday,
  away,
  reminderStatus,
  initialCooldownSec,
  onReportedOrChanged,
}: {
  invitationId: string | null | undefined;
  reportedToday: boolean;
  away: boolean;
  reminderStatus?: FamilyCheckin['reminder_status'];
  initialCooldownSec?: number | null;
  onReportedOrChanged: () => void;
}) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [sentToday, setSentToday] = useState(reminderStatus === 'sent' || reminderStatus === 'cooldown');
  const [cooldownLeft, setCooldownLeft] = useState(() => Math.max(0, Math.ceil(initialCooldownSec ?? 0)));

  useEffect(() => {
    setSentToday(reminderStatus === 'sent' || reminderStatus === 'cooldown');
    if (initialCooldownSec && initialCooldownSec > 0) {
      setCooldownLeft(Math.ceil(initialCooldownSec));
    }
  }, [reminderStatus, initialCooldownSec]);

  useEffect(() => {
    if (cooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [cooldownLeft]);

  // 外出暂停期或已报平安时自动隐藏提醒按钮
  if (away || reminderStatus === 'away' || reportedToday) return null;
  if (!invitationId || reminderStatus === 'unavailable') return null;

  const remind = async () => {
    if (sending || cooldownLeft > 0 || sentToday) return;
    setSending(true);
    try {
      const reply = await sendCheckinReminder(invitationId);
      if (reply.status === 'already_reported') {
        toast('长辈刚刚已经报平安了');
        onReportedOrChanged();
        return;
      }
      if (reply.status === 'away') {
        toast('长辈当前处于外出暂停期，免打扰中');
        onReportedOrChanged();
        return;
      }
      const nextSec = reply.retry_after_seconds ?? reply.cooldown_seconds ?? DEFAULT_COOLDOWN_SEC;
      setSentToday(true);
      setCooldownLeft(Math.max(1, Math.ceil(nextSec)));
      toast('已发送温和问候提醒');
    } catch (err) {
      if (err instanceof ApiError) {
        const retrySec = Number(
          (err.detail as Record<string, unknown> | undefined)?.retry_after_seconds ??
            (err.detail as Record<string, unknown> | undefined)?.cooldown_seconds ??
            0,
        );
        if (err.status === 429 && retrySec > 0) {
          setCooldownLeft(Math.ceil(retrySec));
        }
        if (err.status === 404 || err.status === 401 || err.status === 403) {
          onReportedOrChanged();
        }
        toast(err.message, 'err');
      } else {
        toast('提醒未确认送达，请稍后重试', 'err');
      }
    } finally {
      setSending(false);
    }
  };

  if (cooldownLeft > 0) {
    return (
      <Button kind="ghost" block disabled>
        <BellRing size={17} aria-hidden="true" />
        已发送提醒 · {formatCountdown(cooldownLeft)} 后可再提醒
      </Button>
    );
  }

  if (sentToday) {
    return (
      <p className="eg-remind-done" role="status">
        今天已发送温和提醒，长辈确认后会自动变绿
      </p>
    );
  }

  return (
    <Button kind="ghost" block loading={sending} onClick={() => void remind()}>
      <BellRing size={17} aria-hidden="true" />
      温和提醒父母报平安
    </Button>
  );
}

/** FE-12：按授权动态渲染分项健康状态卡片组（今日报平安、服药进度条、7日慢病色标卡、居家安防卡） */
export function GuardedHealthCards({
  person,
  careCheckin,
  familyCheckin,
  careData,
  onRefresh,
}: {
  person: CarePerson | null;
  careCheckin: CareCheckin | null;
  familyCheckin: FamilyCheckin | null;
  careData: CareHomeData | null;
  onRefresh: () => void;
}) {
  const showCheckin = Boolean(person?.view_checkin || familyCheckin);
  const reportedToday = Boolean(careCheckin?.state === 'reported' || familyCheckin?.reported_today);
  const away = Boolean(
    careCheckin?.state === 'away' ||
      careCheckin?.away ||
      familyCheckin?.away ||
      familyCheckin?.reminder_status === 'away',
  );
  const lastAt = careCheckin?.confirmed_at ?? familyCheckin?.last_checkin_at ?? null;
  const lastDay = careCheckin?.confirmed_day ?? familyCheckin?.last_checkin_day ?? null;
  const source = careCheckin?.source || familyCheckin?.source || '';

  const med = person?.medication_rate ? (careData?.medication ?? null) : null;
  const chronic = person?.chronic ? (careData?.chronic_summary ?? null) : null;
  const security = person?.security ? (careData?.security_summary ?? null) : null;

  return (
    <div className="eg-health-grid">
      {showCheckin && (
        <section className={`eg-care-card eg-status-card ${away ? 'away' : reportedToday ? 'ok' : 'pending'}`}>
          <div className="eg-status-head">
            <div className="eg-care-heading">
              {away ? (
                <CalendarClock size={22} aria-hidden="true" />
              ) : reportedToday ? (
                <CheckCircle2 size={22} aria-hidden="true" />
              ) : (
                <HeartHandshake size={22} aria-hidden="true" />
              )}
              <h3>今日报平安</h3>
            </div>
            <Pill tone={away ? 'blue' : reportedToday ? 'green' : 'orange'}>
              {away ? '外出暂停中' : reportedToday ? '今天已报平安' : (careCheckin?.label ?? '今天尚未报平安')}
            </Pill>
          </div>
          <p className="eg-status-main">
            {away
              ? `外出暂停免打扰${familyCheckin?.away_until ? `（至 ${familyCheckin.away_until}）` : ''}，期间不催报平安`
              : lastAt
                ? `最近确认 · ${when(lastAt)}`
                : lastDay
                  ? `最近确认日期 · ${lastDay}`
                  : '暂无报平安记录'}
          </p>
          {source && !away && <p className="eg-status-sub">确认方式 · {source}</p>}
          {careCheckin?.state === 'stale' && (
            <p className="eg-status-sub">上次查询 {when(careCheckin.updated_at)}，可下拉或点刷新重试。</p>
          )}
          <RemindCheckinControl
            invitationId={familyCheckin?.id ?? careCheckin?.invitation_id}
            reportedToday={reportedToday}
            away={away}
            reminderStatus={familyCheckin?.reminder_status ?? careCheckin?.reminder_status}
            initialCooldownSec={familyCheckin?.cooldown_seconds ?? careCheckin?.cooldown_seconds}
            onReportedOrChanged={onRefresh}
          />
        </section>
      )}

      {person?.medication_rate && (
        <section className="eg-care-card eg-status-card">
          <div className="eg-status-head">
            <div className="eg-care-heading">
              <PillIcon size={21} aria-hidden="true" />
              <h3>今日服药进度</h3>
            </div>
            <Pill tone={med && med.total > 0 && med.completed >= med.total ? 'green' : 'blue'}>
              {med ? (med.total > 0 ? `${med.completed}/${med.total} 次` : '今日无计划') : '已授权'}
            </Pill>
          </div>
          {med && med.total > 0 ? (
            <>
              <p className="eg-status-main">
                今日 {med.total} 次已按时完成 <strong>{med.completed}</strong> 次
              </p>
              <div
                className="eg-med-bar"
                role="progressbar"
                aria-label="今日服药完成进度"
                aria-valuemin={0}
                aria-valuemax={med.total}
                aria-valuenow={med.completed}
              >
                <span style={{ width: `${Math.min(100, Math.round((med.completed / med.total) * 100))}%` }} />
              </div>
              {person.medication_name && med.items.some((it) => it.name) ? (
                <ul className="eg-med-items">
                  {med.items.map((it, idx) => (
                    <li key={`${it.slot}-${it.name ?? idx}`}>
                      <span>
                        {it.slot}
                        {it.name ? ` · ${it.name}` : ''}
                      </span>
                      <b className={it.done ? 'done' : 'wait'}>{it.done ? '已按时服' : '待服'}</b>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="eg-privacy-note">
                  <Lock size={14} aria-hidden="true" />
                  长辈仅共享服药完成进度，具体药名已按隐私授权隐藏
                </p>
              )}
            </>
          ) : (
            <p className="eg-status-sub">
              {med ? '今天暂无登记的服药计划。' : '长辈登记用药计划后，这里会显示今日按时完成次数。'}
            </p>
          )}
        </section>
      )}

      {person?.chronic && (
        <section className="eg-care-card eg-status-card">
          <div className="eg-status-head">
            <div className="eg-care-heading">
              <Activity size={21} aria-hidden="true" />
              <h3>近 7 日血压 / 血糖平稳度</h3>
            </div>
            <Pill
              tone={
                !chronic || chronic.level === 'empty'
                  ? 'gray'
                  : chronic.level === 'stable'
                    ? 'green'
                    : chronic.level === 'fluctuating'
                      ? 'orange'
                      : 'red'
              }
            >
              {chronic ? chronic.label : '待同步'}
            </Pill>
          </div>
          {chronic ? (
            <>
              <p className="eg-status-main">
                近 {chronic.days} 日共测量 <strong>{chronic.count}</strong> 次
              </p>
              {chronic.bp_summary && <p className="eg-status-sub">血压趋势 · {chronic.bp_summary}</p>}
              {chronic.glucose_summary && <p className="eg-status-sub">血糖趋势 · {chronic.glucose_summary}</p>}
            </>
          ) : (
            <p className="eg-status-sub">长辈记录血压或血糖后，这里展示近 7 日整体平稳度色标。</p>
          )}
        </section>
      )}

      {person?.security && (
        <section className="eg-care-card eg-status-card">
          <div className="eg-status-head">
            <div className="eg-care-heading">
              <ShieldCheck size={21} aria-hidden="true" />
              <h3>居家安防状态</h3>
            </div>
            <Pill
              tone={
                !security || security.level === 'normal' ? 'green' : security.level === 'warning' ? 'orange' : 'red'
              }
            >
              {security ? security.label : '今日正常'}
            </Pill>
          </div>
          <p className="eg-status-sub">{security?.detail ?? '门磁、烟雾与燃气监测均正常，有异常会第一时间提醒。'}</p>
        </section>
      )}
    </div>
  );
}

/** FE-14：「请物业上门敲门看一眼」在途引导卡 + 发单底部抽屉（快捷词条 + 橙色防泄密警示条） */
export function RequestVisitPanel({
  elderId,
  elderName,
  visits,
}: {
  elderId: number;
  elderName: string;
  visits: CareVisit[];
}) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const noteId = useId();
  const hintId = useId();
  const navigate = useNavigate();
  const activeVisit = visits.find((v) => v.state !== 'done') ?? null;
  const keyName = `hys-family-care-request-${elderId}`;

  const toggleChip = (phrase: string) => {
    setError('');
    setNote((cur) => {
      if (cur.includes(phrase)) {
        return cur
          .replace(phrase, '')
          .replace(/[，、；\s]{2,}/g, '，')
          .replace(/^[，、；\s]+|[，、；\s]+$/g, '');
      }
      const next = cur.trim() ? `${cur.trim()}，${phrase}` : phrase;
      return next.slice(0, NOTE_MAX);
    });
  };

  const looksLikePasscode = /密码|\b\d{6}\b/.test(note);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !note.trim()) return;
    if (looksLikePasscode) {
      setError('为保护家庭安全，请删去门锁密码后再提交');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const key =
        sessionStorage.getItem(keyName) ??
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (part) => part.toString(16).padStart(2, '0')).join('');
      sessionStorage.setItem(keyName, key);
      const result = await askVisit(elderId, key, note.trim());
      sessionStorage.removeItem(keyName);
      setOpen(false);
      setNote('');
      navigate(`${CARE_PATH}/visit/${result.visit.id}`, { state: result.merged ? { merged: true } : undefined });
    } catch (reason) {
      if (reason instanceof ApiError && reason.status === 409) sessionStorage.removeItem(keyName);
      setError(reason instanceof Error ? reason.message : '提交失败，请稍后重试');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section className="eg-care-card eg-visit-entry-card">
        <div className="eg-status-head">
          <div className="eg-care-heading">
            <DoorOpen size={22} aria-hidden="true" />
            <h3>线下敲门核实平安</h3>
          </div>
          {activeVisit && <Pill tone="orange">{activeVisit.label}</Pill>}
        </div>

        {activeVisit ? (
          <div className="eg-active-visit-box">
            <p className="eg-status-main">
              已有进行中的核实单 <strong>{activeVisit.no}</strong>（{when(activeVisit.created_at)} 发起）
            </p>
            <p className="eg-status-sub">
              同一位长辈同时只派发一张工单，您可以直接查看实时四步进度，或补充最新联络情况并入原单。
            </p>
            <div className="eg-visit-actions">
              <Link className="r-btn primary block" to={`${CARE_PATH}/visit/${activeVisit.id}`}>
                查看原单实时进度
              </Link>
              <Button kind="ghost" block onClick={() => setOpen(true)}>
                补充联络说明（并入原单）
              </Button>
            </div>
          </div>
        ) : (
          <>
            <p className="eg-status-sub">
              联系不上{elderName}时，可请当班物业人员上门敲门看一眼。工单仅展示房号与联络说明，严格隔离病历与用药隐私。
            </p>
            <Button block onClick={() => setOpen(true)}>
              请物业上门敲门看一眼
            </Button>
          </>
        )}

        {visits.length > 0 && (
          <div className="eg-visit-history">
            <small className="eg-history-title">近期核实记录</small>
            {visits.map((visit) => (
              <Link className="eg-care-link muted" key={visit.id} to={`${CARE_PATH}/visit/${visit.id}`}>
                <span>
                  {when(visit.created_at)} · {visit.outcome ?? visit.label}
                </span>
                <ArrowRight size={18} aria-hidden="true" />
              </Link>
            ))}
          </div>
        )}
      </section>

      {open && (
        <div className="eg-sheet-mask on">
          <button
            type="button"
            className="eg-sheet-backdrop"
            tabIndex={-1}
            aria-label="关闭抽屉"
            onClick={() => !busy && setOpen(false)}
          />
          <div className="eg-sheet" role="dialog" aria-modal="true" aria-labelledby={`${noteId}-title`}>
            <h3 id={`${noteId}-title`}>
              {activeVisit ? `补充联络说明（并入 ${activeVisit.no}）` : `请物业上门看一眼 · ${elderName}`}
            </h3>

            {activeVisit && (
              <div className="eg-sheet-active-tip">
                <span>当前已有在途核实单 {activeVisit.no}，提交后将自动合并至原单，不重复派单。</span>
                <Link to={`${CARE_PATH}/visit/${activeVisit.id}`} onClick={() => setOpen(false)}>
                  直接看进度
                </Link>
              </div>
            )}

            <div className="eg-warn-banner" id={hintId}>
              <AlertTriangle size={20} aria-hidden="true" />
              <span>请勿填写病历、具体药名或门锁密码。只写联络情况，方便值班员敲门核实。</span>
            </div>

            <fieldset className="eg-quick-chips" aria-label="快捷原因词条">
              {QUICK_REASONS.map((phrase) => {
                const active = note.includes(phrase);
                return (
                  <button
                    key={phrase}
                    type="button"
                    className={`eg-quick-chip${active ? ' on' : ''}`}
                    aria-pressed={active}
                    onClick={() => toggleChip(phrase)}
                    disabled={busy}
                  >
                    {phrase}
                  </button>
                );
              })}
            </fieldset>

            <form className="eg-sheet-form" onSubmit={submit}>
              <label htmlFor={noteId}>核实说明（必填，最多 {NOTE_MAX} 字）</label>
              <textarea
                id={noteId}
                aria-describedby={hintId}
                maxLength={NOTE_MAX}
                required
                rows={3}
                placeholder="点选上方快捷词条，或补充例如：上午打了三次电话都没人接"
                value={note}
                disabled={busy}
                onChange={(event) => {
                  setNote(event.target.value);
                  if (error) setError('');
                }}
              />
              <div className="eg-char-count">
                <span>{looksLikePasscode ? '检测到疑似密码字样，请勿填写门锁密码' : '值班员将在敲门后回执结果'}</span>
                <span>
                  {note.length}/{NOTE_MAX}
                </span>
              </div>
              {error && (
                <p role="alert" className="eg-care-error">
                  {error}
                </p>
              )}
              <div className="eg-sheet-btns">
                <Button kind="ghost" type="button" disabled={busy} onClick={() => setOpen(false)}>
                  取消
                </Button>
                <Button type="submit" loading={busy} disabled={!note.trim()}>
                  {activeVisit ? '并入原核实单' : '提交上门核实单'}
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
