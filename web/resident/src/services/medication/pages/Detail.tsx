import { CalendarPlus, Check, Minus, PackagePlus, Plus, ReceiptText, X } from 'lucide-react';
import { type CSSProperties, Fragment, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { sendToFamilyPlan, sendToLedger } from '../../../lib/link-bus';
import { BillsGlassMenu, BillsHeader, type BillsMenuItem } from '../../bills/BillsUi';
import { type Dose, dayText, doseText, getMed, type MedDetail, restock, setTimes, stopMed } from '../api';
import { hueOf, MedIcon, stagger } from '../look';
import { usePatient } from '../patient';
import { BASE, courseOf } from './Home';
import { TimeField } from './TimeField';

const DAYS = 7;

/** 北京日期 YYYY-MM-DD，往前推 n 天 */
function dayBefore(n: number) {
  const d = new Date(Date.now() - n * 86_400_000);
  return d.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

/** 药还没回来：药名大卡（药图标、药名、规格、每次几粒/每天几次）+ 开始/吃到两行 +「每天几点提醒」三个时间格 +「这一周」打卡格子 */
function MedSkeleton() {
  return (
    <Skeleton>
      <section className="md-dh md-sk-dh">
        <Sk w={60} h={60} r={19} style={{ marginBottom: 6 }} />
        <Sk w={170} h={23} r={7} style={{ margin: '3px 0' }} />
        <Sk w={90} h={15} r={5} style={{ margin: '3px 0' }} />
        <div className="md-tags">
          <Sk w={84} h={30} r={14} />
          <Sk w={84} h={30} r={14} />
        </div>
      </section>
      <section className="md-card md-kvs">
        <div>
          <Emoji e="📅" size={19} />
          <span>开始</span>
          <Sk w={70} h={17} r={6} style={{ marginTop: 3 }} />
        </div>
        <div>
          <Emoji e="🏁" size={19} />
          <span>吃到</span>
          <Sk w={56} h={17} r={6} style={{ marginTop: 3 }} />
        </div>
      </section>
      <section className="md-card">
        <div className="md-card-h">
          <h3>每天几点提醒</h3>
          <span>点时间可以改</span>
        </div>
        <div className="md-times">
          {[1, 2, 3].map((n) => (
            <div key={n} className="md-time">
              <Sk w={40} h={13} r={5} style={{ margin: '2px 0' }} />
              <Sk w={70} h={24} r={7} style={{ margin: '3px 0' }} />
            </div>
          ))}
        </div>
      </section>
      <section className="md-card">
        <div className="md-card-h">
          <h3>这一周</h3>
        </div>
        <div className="md-week" style={{ '--cols': DAYS } as CSSProperties}>
          <span />
          {Array.from({ length: DAYS }, (_, c) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
            <Sk key={c} w={26} h={12} r={4} />
          ))}
          {[0, 1].map((r) => (
            <Fragment key={r}>
              <Sk w={38} h={13} r={4} style={{ justifySelf: 'start' }} />
              {Array.from({ length: DAYS }, (_, c) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
                <Sk key={c} w={30} h={30} r={10} />
              ))}
            </Fragment>
          ))}
        </div>
      </section>
    </Skeleton>
  );
}

/** 这一周每个提醒时刻吃没吃：服药记录由到点提醒生成（A4-36），没有记录的格子是空的 */
function Week({ m }: { m: MedDetail }) {
  const days = Array.from({ length: DAYS }, (_, i) => dayBefore(DAYS - 1 - i));
  const at = new Map<string, Dose>();
  for (const d of m.history) at.set(d.due_at.slice(0, 16), d);
  const taken = m.history.filter((d) => d.status === 'taken').length;
  const counted = m.history.filter((d) => d.status !== 'pending').length;
  return (
    <section className="md-card md-in" style={stagger(3)}>
      <div className="md-card-h">
        <h3>这一周</h3>
        {counted > 0 && (
          <span className="md-rate">
            按时吃了 <b>{Math.round((taken / counted) * 100)}%</b>
          </span>
        )}
      </div>
      <div className="md-week" style={{ '--cols': DAYS } as CSSProperties}>
        <span />
        {days.map((d, i) => (
          <small key={d} className={i === DAYS - 1 ? 'today' : ''}>
            {i === DAYS - 1 ? '今天' : `${Number(d.slice(8))}日`}
          </small>
        ))}
        {m.times.map((t, r) => (
          <Fragment key={t}>
            <small className="md-week-t">{t}</small>
            {days.map((d, c) => {
              const dose = at.get(`${d}T${t}`);
              const st = dose?.status ?? 'none';
              return (
                <i key={d} className={`md-cell ${st}`} style={stagger(r * DAYS + c)}>
                  {st === 'taken' ? (
                    <Check size={13} strokeWidth={3} />
                  ) : st === 'missed' ? (
                    <X size={13} strokeWidth={3} />
                  ) : null}
                </i>
              );
            })}
          </Fragment>
        ))}
      </div>
      <div className="md-lgd">
        <span>
          <i className="md-cell taken" />
          吃了
        </span>
        <span>
          <i className="md-cell missed" />
          没吃
        </span>
        <span>
          <i className="md-cell none" />
          没记录
        </span>
      </div>
      {m.history.length === 0 && <p className="md-sub">还没有服药记录。到点提醒以后，每次吃没吃都会记在这里。</p>}
    </section>
  );
}

/** 还能吃几天（A5-38）：按一盒多少、每天吃的量估的；快吃完了标出来，续上药了点一下重新算 */
function Supply({ m, onSaved }: { m: MedDetail; onSaved: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [boxes, setBoxes] = useState(1);
  const [left, setLeft] = useState('');
  const [busy, setBusy] = useState(false);
  const s = m.supply;
  if (!s || m.stopped) return null;
  const daily = (m.dose ?? 0) * (m.times_per_day ?? 0);
  const full = daily ? Math.min(1, s.days_left / 30) : 0;
  const save = (body: { boxes?: number; left?: number }) => {
    setBusy(true);
    restock(m.id, body).then(
      (r) => {
        setBusy(false);
        setOpen(false);
        toast(`好的，大约还能吃 ${r.supply?.days_left ?? 0} 天`);
        onSaved();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <section className={`md-card md-supply md-in${s.refill ? ' low' : ''}`} style={stagger(2)}>
      <div className="md-card-h">
        <h3>还能吃多久</h3>
        {s.refill && <span className="md-low-tag">快吃完了</span>}
      </div>
      <p className="md-supply-n">
        大约还能吃 <b>{s.days_left}</b> 天<small>（还剩 {doseText(s.left, m.dose_unit)}）</small>
      </p>
      <span className="md-course-bar">
        <i style={{ '--w': full, '--hue': s.refill ? '#e0703a' : hueOf(m.name) } as CSSProperties} />
      </span>
      <p className="md-sub">
        {s.refill ? '记得去医院或药店续上。' : '按一盒多少、每天吃的量估的，快吃完前 5 天提醒您。'}
      </p>
      {open ? (
        <div className="md-restock">
          <div className="md-restock-row">
            <span>又买了</span>
            <div className="md-step">
              <button type="button" aria-label="少一盒" onClick={() => setBoxes(Math.max(1, boxes - 1))}>
                <Minus size={16} />
              </button>
              <b>{boxes} 盒</b>
              <button type="button" aria-label="多一盒" onClick={() => setBoxes(Math.min(20, boxes + 1))}>
                <Plus size={16} />
              </button>
            </div>
            <Button loading={busy} onClick={() => save({ boxes })}>
              好了
            </Button>
          </div>
          <div className="md-restock-row">
            <span>或者数一数还剩</span>
            <input
              className="md-restock-in"
              inputMode="decimal"
              placeholder="多少"
              value={left}
              onChange={(e) => setLeft(e.target.value.replace(/[^\d.]/g, ''))}
            />
            <small>{m.dose_unit}</small>
            <Button kind="ghost" disabled={!left || busy} onClick={() => save({ left: Number(left) })}>
              记上
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" className="md-restock-btn" onClick={() => setOpen(true)}>
          <PackagePlus size={18} />
          续上药了
        </button>
      )}
    </section>
  );
}

function EditTimes({ m, onSaved }: { m: MedDetail; onSaved: () => void }) {
  const toast = useToast();
  const [times, setT] = useState(m.times);
  const [busy, setBusy] = useState(false);
  const changed = times.join() !== m.times.join();
  const save = () => {
    setBusy(true);
    setTimes(m.id, times).then(
      () => {
        setBusy(false);
        toast('提醒时间改好了');
        onSaved();
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  return (
    <section className="md-card md-in" style={stagger(2)}>
      <div className="md-card-h">
        <h3>每天几点提醒</h3>
        <span>点时间可以改</span>
      </div>
      <div className="md-times">
        {times.map((t, i) => (
          <TimeField
            key={m.times[i]}
            label={`第 ${i + 1} 次`}
            value={t}
            onChange={(v) => setT(times.map((x, j) => (j === i ? v : x)))}
          />
        ))}
        {changed && (
          <Button block loading={busy} onClick={save}>
            保存提醒时间
          </Button>
        )}
      </div>
    </section>
  );
}

/** 药品详情（原型 A1-52「药品详情」）：吃法、吃到哪天、这一周吃没吃、改提醒时间、停用。 */
export default function Detail() {
  const { id = '' } = useParams();
  const { qs } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const [m, reload, error] = useLoad(() => getMed(id), [id]);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  const course = m ? courseOf(m) : null;
  const stop = () => {
    if (!m) return;
    setBusy(true);
    stopMed(m.id).then(
      () => {
        toast(`已停用${m.name}`);
        navigate(`${BASE}${qs}`, { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };
  const menuItems: BillsMenuItem[] = m
    ? [
        {
          key: 'ledger',
          label: '顺便记一笔药费',
          icon: <ReceiptText size={16} strokeWidth={2} />,
          onClick: () =>
            sendToLedger(navigate, {
              amount: '',
              category: 'medical',
              merchant: '购药',
              note: m.spec ? `${m.name}（${m.spec}）` : m.name,
              source: { kind: 'link', label: '用药提醒', to: `${BASE}/${m.id}${qs}` },
            }),
        },
        {
          key: 'refill-plan',
          label: '提醒去续药',
          icon: <CalendarPlus size={16} strokeWidth={2} />,
          onClick: () =>
            sendToFamilyPlan(navigate, {
              title: `续药：${m.name}`,
              content: m.spec ? `记得去医院或药店续配 ${m.name}（${m.spec}）。` : `记得去医院或药店续配 ${m.name}。`,
              source: { kind: 'link', label: '用药提醒', to: `${BASE}/${m.id}${qs}` },
            }),
        },
      ]
    : [];
  return (
    <div className="r-page bl-page md-page">
      <BillsHeader title={m?.name ?? '药品'} right={m ? <BillsGlassMenu items={menuItems} /> : undefined} />
      <div className="r-scroll md-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !m ? (
          <MedSkeleton />
        ) : (
          <>
            <section className="md-dh md-in" style={{ ...stagger(0), '--hue': hueOf(m.name) } as CSSProperties}>
              <MedIcon name={m.name} unit={m.dose_unit} route={m.route} size={60} />
              <h2>{m.name}</h2>
              {m.spec && <small>{m.spec}</small>}
              <div className="md-tags">
                <span>每次 {doseText(m.dose, m.dose_unit)}</span>
                <span>{m.as_needed ? '必要时吃' : `每天 ${m.times_per_day} 次`}</span>
                {m.timing && <span>{m.timing_text}</span>}
                {m.stopped && <span className="off">已停用</span>}
              </div>
            </section>
            <section className="md-card md-kvs md-in" style={stagger(1)}>
              <div>
                <Emoji e="📅" size={19} />
                <span>开始</span>
                <b>{dayText(m.start_date)}</b>
              </div>
              <div>
                <Emoji e="🏁" size={19} />
                <span>吃到</span>
                <b>{m.end_date ? `${dayText(m.end_date)}，之后不再提醒` : '一直吃'}</b>
              </div>
              {course && (
                <div className="md-course md-course-l">
                  <span className="md-course-bar">
                    <i style={{ '--w': course.ratio, '--hue': hueOf(m.name) } as CSSProperties} />
                  </span>
                  <small>
                    {course.total} 天的疗程，{course.left > 0 ? `还剩 ${course.left} 天` : '今天是最后一天'}
                  </small>
                </div>
              )}
              {m.note && (
                <div>
                  <Emoji e="📝" size={19} />
                  <span>备注</span>
                  <b>{m.note}</b>
                </div>
              )}
              {m.from_scan && (
                <div>
                  <Emoji e="✨" size={19} />
                  <span>来源</span>
                  <b>拍药盒认的或管家记下的，核对过</b>
                </div>
              )}
            </section>
            <Supply m={m} onSaved={reload} />
            {!m.as_needed && !m.stopped && <EditTimes key={m.times.join()} m={m} onSaved={reload} />}
            {!m.as_needed && <Week m={m} />}
            {!m.stopped &&
              (ask ? (
                <section className="md-card md-stop md-in">
                  <b>停用{m.name}？</b>
                  <p className="md-sub">停用后不再提醒，以前的记录还在。医生让停药再停。</p>
                  <div className="md-row">
                    <Button kind="ghost" onClick={() => setAsk(false)}>
                      取消
                    </Button>
                    <Button kind="danger" loading={busy} onClick={stop}>
                      停用
                    </Button>
                  </div>
                </section>
              ) : (
                <button className="md-stop-btn md-in" style={stagger(4)} onClick={() => setAsk(true)}>
                  停用这个药
                </button>
              ))}
          </>
        )}
      </div>
    </div>
  );
}
