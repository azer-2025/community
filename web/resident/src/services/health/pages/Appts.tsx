import { CalendarPlus, Clock3 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { type Appt, answerAppt, BASE, cancelAppt, dayText, getAppts, getMeta, slotEnd } from '../api';
import { SummaryView, stagger } from './parts';

const OPEN = ['pending', 'confirmed', 'moved'];

/** 一张预约卡的占位：状态胶囊 + 单号、日期和时段、科室医生和就诊人、底下一行操作 */
function ApptSk({ ops }: { ops: boolean }) {
  return (
    <div className="r-card hl-appt">
      <header>
        <Sk w={58} h={22} r={11} />
        <Sk w={76} h={12} r={4} />
      </header>
      <div className="hl-appt-main">
        <span className="hl-appt-day">
          <Sk w={70} h={17} r={6} style={{ margin: '3px 0' }} />
          <Sk w={104} h={15} r={5} style={{ margin: '3px 0' }} />
        </span>
        <span className="hl-appt-doc" style={{ flex: 1 }}>
          <Sk w="70%" h={15} r={5} style={{ margin: '3px 0' }} />
          <Sk w="34%" h={13} r={5} style={{ margin: '3px 0' }} />
        </span>
      </div>
      {ops && (
        <div className="hl-appt-ops">
          <Sk w={150} h={15} r={5} style={{ margin: '4px 0' }} />
          <Sk w={60} h={15} r={5} />
        </div>
      )}
    </div>
  );
}

/** 预约还没回来：「待就诊」两张、「以前的」一张预约卡 */
function ApptsSkeleton() {
  return (
    <Skeleton className="r-scroll hl-scroll">
      <h3 className="hl-h3">待就诊</h3>
      <ApptSk ops />
      <ApptSk ops={false} />
      <h3 className="hl-h3">以前的</h3>
      <ApptSk ops={false} />
    </Skeleton>
  );
}

/** 我的预约（A4-42、A4-43）：自己和家人的预约；中心改了时间的点同意或不同意；就诊前 2 小时以外可以取消 */
export default function Appts() {
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getAppts()]));
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) {
    return (
      <div className="r-page hl-page">
        <NavBar title="我的预约" />
        <ApptsSkeleton />
      </div>
    );
  }
  const [meta, appts] = data;
  const upcoming = appts.filter((a) => OPEN.includes(a.status)).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = appts.filter((a) => !OPEN.includes(a.status));
  return (
    <div className="r-page hl-page">
      <NavBar
        title="我的预约"
        right={
          <Link to={`${BASE}/book`} className="hl-nav-btn">
            <CalendarPlus size={16} />
            预约
          </Link>
        }
      />
      <div className="r-scroll hl-scroll">
        {appts.length === 0 && <Empty>还没有预约，去「预约挂号」约一个吧</Empty>}
        {upcoming.length > 0 && <h3 className="hl-h3">待就诊</h3>}
        {upcoming.map((a, i) => (
          <ApptCard key={a.id} a={a} i={i} cancelHours={meta.cancel_hours} onChange={reload} />
        ))}
        {past.length > 0 && <h3 className="hl-h3">以前的</h3>}
        {past.map((a, i) => (
          <ApptCard key={a.id} a={a} i={upcoming.length + i} cancelHours={meta.cancel_hours} onChange={reload} />
        ))}
      </div>
    </div>
  );
}

function ApptCard({ a, i, cancelHours, onChange }: { a: Appt; i: number; cancelHours: number; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(false);
  const canCancel = OPEN.includes(a.status) && new Date(a.starts_at).getTime() - Date.now() > cancelHours * 3600_000;
  const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try {
      await fn();
      toast(done);
      onChange();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy('');
    }
  };
  const from = a.moved_from ? a.moved_from.slice(11, 16) : '';
  return (
    <article className={`r-card hl-appt ${a.status} hl-in`} style={stagger(i)}>
      <header>
        <span className={`hl-st ${a.status}`}>{a.status_name}</span>
        <small>{a.no}</small>
      </header>
      <div className="hl-appt-main">
        <span className="hl-appt-day">
          <b>{dayText(a.day)}</b>
          <span>
            <Clock3 size={14} />
            {a.at}–{slotEnd(a.at)}
          </span>
        </span>
        <span className="hl-appt-doc">
          {a.doctor.dept} · {a.doctor.name}医生
          <small>
            {a.patient.name}
            {a.booked_by && a.booked_by.id !== a.patient.id ? ` · ${a.booked_by.name}代约` : ''}
          </small>
        </span>
      </div>
      {a.status === 'moved' && (
        <div className="hl-moved">
          <p>
            中心把时间从 {a.moved_from ? `${dayText(a.moved_from.slice(0, 10))} ${from}` : '原来的时间'}{' '}
            改到了上面这个时间：
            {a.move_reason}。同意就按新时间去，不同意这个预约就取消。
          </p>
          <div className="hl-two">
            <Button
              kind="ghost"
              loading={busy === 'no'}
              onClick={() => run('no', () => answerAppt(a.id, false), '已取消这个预约')}
            >
              不同意
            </Button>
            <Button
              loading={busy === 'yes'}
              onClick={() => run('yes', () => answerAppt(a.id, true), '好的，按新时间去')}
            >
              同意新时间
            </Button>
          </div>
        </div>
      )}
      {a.status === 'cancelled' && (
        <p className="hl-muted">
          {a.cancelled_by === 'clinic' ? '中心取消' : '已取消'}
          {a.cancel_reason ? `：${a.cancel_reason}` : ''}
        </p>
      )}
      {a.note && <p className="hl-muted">备注：{a.note}</p>}
      {open && a.summary && <SummaryView summary={a.summary} />}
      {(a.summary || (canCancel && a.status !== 'moved')) && (
        <div className="hl-appt-ops">
          {a.summary ? (
            <button type="button" className="hl-link" onClick={() => setOpen((v) => !v)}>
              {open ? '收起问诊摘要' : '看随预约交的问诊摘要'}
            </button>
          ) : (
            <span />
          )}
          {canCancel && a.status !== 'moved' && (
            <button
              type="button"
              className="hl-cancel"
              disabled={busy === 'cancel'}
              onClick={() => run('cancel', () => cancelAppt(a.id), '已取消')}
            >
              {busy === 'cancel' ? '取消中…' : '取消预约'}
            </button>
          )}
        </div>
      )}
    </article>
  );
}
