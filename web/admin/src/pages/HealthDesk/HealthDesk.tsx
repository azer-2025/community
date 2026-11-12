import { CalendarClock, ClipboardList, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../api/client';
import {
  type ApptStatus,
  type DeskAppt,
  type DeskList,
  dayText,
  type HealthDoctor,
  type Slot,
  SUMMARY_FIELDS,
  slotEnd,
} from '../../api/health';
import {
  Badge,
  Empty,
  Field,
  Loading,
  Modal,
  PageHead,
  Presence,
  Segmented,
  type Tone,
  useLoad,
  useToast,
} from '../../components';
import { fmtTime } from '../../format';
import './health-desk.css';

const BASE = '/api/health/desk';
const ORDER: ApptStatus[] = ['pending', 'confirmed', 'moved', 'done', 'cancelled'];
const TONE: Record<ApptStatus, Tone> = {
  pending: 'orange',
  confirmed: 'green',
  moved: 'purple',
  done: 'gray',
  cancelled: 'gray',
};

async function post<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
}

/**
 * 问诊预约工作台（A4-43，D-102、D-122）：卫生服务中心前台确认居民的预约、改时间（居民同意才算）、取消、标记已就诊；
 * 医生看随预约来的问诊摘要，点「有用」或「不准」。
 */
export default function HealthDesk() {
  const toast = useToast();
  const [status, setStatus] = useState<ApptStatus | ''>('pending');
  const [day, setDay] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [moving, setMoving] = useState<DeskAppt | null>(null);
  const [cancelling, setCancelling] = useState<DeskAppt | null>(null);
  const [viewing, setViewing] = useState<DeskAppt | null>(null);
  const [data, reload, error] = useLoad(
    () => api<DeskList>(`${BASE}/appointments?${new URLSearchParams({ status, ...(day ? { day } : {}) })}`),
    [status, day],
  );

  const act = async (a: DeskAppt, path: string, done: string) => {
    setBusy(a.id);
    try {
      await post(`${BASE}/appointments/${a.id}/${path}`);
      toast(done);
      reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(null);
    }
  };

  const options: { value: ApptStatus | ''; label: string }[] = [
    ...ORDER.map((k) => ({ value: k, label: data ? `${data.statuses[k]} ${data.counts[k]}` : '…' })),
    { value: '', label: '全部' },
  ];
  const overdue = data?.items.filter((a) => a.overdue).length ?? 0;

  return (
    <div className="page">
      <PageHead
        title="问诊预约"
        sub="居民在 AI 问诊里约的本中心号源。工作时间内 2 小时内确认；改时间要居民同意才算，居民不同意就自动取消"
      />
      {overdue > 0 && status === 'pending' && (
        <div className="hd-alert">
          <CalendarClock size={16} />有 {overdue} 个预约提交超过 2 小时还没确认，请先处理
        </div>
      )}
      <div className="card">
        <div className="card-head hd-head">
          <Segmented value={status} onChange={setStatus} options={options} />
          <div className="hd-day">
            <input
              className="input sm"
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              aria-label="就诊日期"
            />
            {day ? (
              <button type="button" className="btn sm" onClick={() => setDay('')}>
                全部日期
              </button>
            ) : (
              data && (
                <button type="button" className="btn sm" onClick={() => setDay(data.today)}>
                  只看今天
                </button>
              )
            )}
          </div>
        </div>
        {error ? (
          <Empty>预约没有加载出来：{error}</Empty>
        ) : !data ? (
          <Loading />
        ) : data.items.length === 0 ? (
          <Empty>{status ? `没有「${data.statuses[status]}」的预约` : '这一天没有预约'}</Empty>
        ) : (
          <table className="table hd-table">
            <thead>
              <tr>
                <th>就诊时间</th>
                <th>居民</th>
                <th>医生</th>
                <th>备注与摘要</th>
                <th>状态</th>
                <th className="r">操作</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((a) => (
                <tr key={a.id}>
                  <td>
                    <strong>{dayText(a.day)}</strong>
                    <div className="mono hd-time">
                      {a.at}–{slotEnd(a.at)}
                    </div>
                  </td>
                  <td>
                    {a.patient.name}
                    <div className="muted small">
                      {a.patient.house} · 尾号 {a.patient.phone_tail}
                    </div>
                    {a.booked_by && a.booked_by.id !== a.patient.id && (
                      <div className="muted small">{a.booked_by.name} 代约</div>
                    )}
                  </td>
                  <td>
                    {a.doctor.name}
                    <div className="muted small">
                      {a.doctor.dept} · {a.doctor.title}
                    </div>
                  </td>
                  <td className="hd-note">
                    {a.note && <div className="small">{a.note}</div>}
                    {a.summary ? (
                      <button type="button" className="hd-sum" onClick={() => setViewing(a)}>
                        <ClipboardList size={14} />
                        问诊摘要：{a.summary.chief}
                        {a.summary_review && (
                          <Badge tone={a.summary_review === 'ok' ? 'green' : 'red'}>
                            {a.summary_review === 'ok' ? '有用' : '不准'}
                          </Badge>
                        )}
                      </button>
                    ) : (
                      !a.note && <span className="muted small">—</span>
                    )}
                  </td>
                  <td>
                    <Badge tone={TONE[a.status]} dot>
                      {a.status_name}
                    </Badge>
                    {a.overdue && <div className="hd-late">超过 2 小时未确认</div>}
                    {a.status === 'moved' && <div className="muted small">等居民同意 · {a.move_reason}</div>}
                    {a.status === 'cancelled' && (
                      <div className="muted small">
                        {a.cancelled_by === 'clinic' ? '中心' : '居民'}取消{a.cancel_reason && `：${a.cancel_reason}`}
                      </div>
                    )}
                    <div className="muted small">
                      {a.no} · {fmtTime(a.created_at)} 提交
                    </div>
                  </td>
                  <td className="r">
                    <div className="hd-ops">
                      {a.status === 'pending' && (
                        <button
                          type="button"
                          className="btn sm primary"
                          disabled={busy === a.id}
                          onClick={() => act(a, 'confirm', `已确认，已通知${a.patient.name}`)}
                        >
                          确认
                        </button>
                      )}
                      {(a.status === 'pending' || a.status === 'confirmed') && (
                        <button type="button" className="btn sm" onClick={() => setMoving(a)}>
                          改时间
                        </button>
                      )}
                      {a.status === 'confirmed' && new Date(a.starts_at) <= new Date() && (
                        <button
                          type="button"
                          className="btn sm"
                          disabled={busy === a.id}
                          onClick={() => act(a, 'done', '已标记就诊')}
                        >
                          已就诊
                        </button>
                      )}
                      {(a.status === 'pending' || a.status === 'confirmed' || a.status === 'moved') && (
                        <button type="button" className="btn sm ghost-danger" onClick={() => setCancelling(a)}>
                          取消
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <Presence>
        {moving && (
          <MoveDialog
            appt={moving}
            onClose={() => setMoving(null)}
            onDone={() => {
              setMoving(null);
              reload();
            }}
          />
        )}
      </Presence>
      <Presence>
        {cancelling && (
          <CancelDialog
            appt={cancelling}
            onClose={() => setCancelling(null)}
            onDone={() => {
              setCancelling(null);
              reload();
            }}
          />
        )}
      </Presence>
      <Presence>
        {viewing && (
          <SummaryDialog
            appt={viewing}
            onClose={() => setViewing(null)}
            onDone={() => {
              setViewing(null);
              reload();
            }}
          />
        )}
      </Presence>
    </div>
  );
}

function MoveDialog({ appt, onClose, onDone }: { appt: DeskAppt; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [doctors] = useLoad(() => api<{ days: string[]; doctors: HealthDoctor[] }>(`${BASE}/doctors`));
  const [day, setDay] = useState(appt.day);
  const [at, setAt] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [slots, , slotError] = useLoad(
    () =>
      api<Slot[]>(
        `${BASE}/slots?${new URLSearchParams({ doctor_id: String(appt.doctor.id), day, exclude: String(appt.id) })}`,
      ),
    [day],
  );
  const save = async () => {
    setBusy(true);
    try {
      await post(`${BASE}/appointments/${appt.id}/move`, { day, at, reason });
      toast(`已改时间，等${appt.patient.name}同意`);
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`改时间 · ${appt.patient.name}`}
      onClose={onClose}
      width={560}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            先不改
          </button>
          <button type="button" className="btn primary" disabled={!at || !reason.trim() || busy} onClick={save}>
            改到 {at ? `${dayText(day)} ${at}` : '…'}
          </button>
        </>
      }
    >
      <p className="muted small hd-tip">
        原来是 {dayText(appt.day)} {appt.at}，{appt.doctor.dept} {appt.doctor.name}
        。改了以后居民手机上会收到消息，同意才算数，不同意就取消。
      </p>
      <Field label="日期">
        <div className="hd-days">
          {(doctors?.days ?? [appt.day]).map((d) => (
            <button
              key={d}
              type="button"
              className={`hd-chip${d === day ? ' on' : ''}`}
              onClick={() => {
                setDay(d);
                setAt('');
              }}
            >
              {dayText(d)}
            </button>
          ))}
        </div>
      </Field>
      <Field label="时段" hint="灰的是约满了或太近的">
        {slotError ? (
          <span className="red small">{slotError}</span>
        ) : !slots ? (
          <Loading />
        ) : slots.length === 0 ? (
          <span className="muted small">{appt.doctor.name}医生这天不出诊</span>
        ) : (
          <div className="hd-slots">
            {slots.map((s) => (
              <button
                key={s.at}
                type="button"
                disabled={!s.open || (day === appt.day && s.at === appt.at)}
                className={`hd-chip${s.at === at ? ' on' : ''}`}
                onClick={() => setAt(s.at)}
              >
                {s.at}
                <small>余 {s.left}</small>
              </button>
            ))}
          </div>
        )}
      </Field>
      <Field label="为什么改" required hint="居民会看到">
        <input
          className="input"
          maxLength={100}
          value={reason}
          placeholder="如：医生那天上午外出会诊"
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </Modal>
  );
}

function CancelDialog({ appt, onClose, onDone }: { appt: DeskAppt; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await post(`${BASE}/appointments/${appt.id}/cancel`, { reason });
      toast('已取消，已通知居民');
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <Modal
      title={`取消预约 · ${appt.patient.name}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            不取消
          </button>
          <button type="button" className="btn danger" disabled={!reason.trim() || busy} onClick={save}>
            确定取消
          </button>
        </>
      }
    >
      <p className="muted small hd-tip">
        {dayText(appt.day)} {appt.at} · {appt.doctor.dept} {appt.doctor.name}。取消后会发消息和短信告诉居民。
      </p>
      <Field label="取消原因" required hint="居民会看到">
        <input
          className="input"
          maxLength={100}
          value={reason}
          placeholder="如：医生临时请假"
          onChange={(e) => setReason(e.target.value)}
        />
      </Field>
    </Modal>
  );
}

function SummaryDialog({ appt, onClose, onDone }: { appt: DeskAppt; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const review = async (value: 'ok' | 'bad') => {
    try {
      await post(`${BASE}/appointments/${appt.id}/review`, { review: value });
      toast(value === 'ok' ? '谢谢，已记下摘要有用' : '已记下摘要不准，我们会改进');
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  return (
    <Modal
      title={`问诊摘要 · ${appt.patient.name}`}
      onClose={onClose}
      footer={
        <>
          <button
            type="button"
            className={`btn${appt.summary_review === 'bad' ? ' danger' : ''}`}
            onClick={() => review('bad')}
          >
            <ThumbsDown size={14} />
            不准
          </button>
          <button type="button" className="btn primary" onClick={() => review('ok')}>
            <ThumbsUp size={14} />
            有用
          </button>
        </>
      }
    >
      <p className="muted small hd-tip">居民随预约提交的，由 AI 根据居民的自述整理，没有经过医生核实，仅供接诊参考。</p>
      <dl className="hd-dl">
        {Object.entries(SUMMARY_FIELDS).map(([k, name]) => (
          <div key={k}>
            <dt>{name}</dt>
            <dd className={appt.summary?.[k] === '未提到' ? 'muted' : ''}>{appt.summary?.[k] ?? '未提到'}</dd>
          </div>
        ))}
      </dl>
      <span className="hd-ai">AI 生成</span>
    </Modal>
  );
}
