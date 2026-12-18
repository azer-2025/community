import { Check, FileText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import {
  BASE,
  book,
  type Doctor,
  dayText,
  getDoctors,
  getMeta,
  getPeople,
  getSlots,
  makeSummary,
  type Summary,
  slotEnd,
} from '../api';
import { checkedVisitSummary, VISIT_SUMMARY_FIELDS } from '../visit-summary';
import { stagger, TopNote } from './parts';

const WEEK = '日一二三四五六';

/** 出诊时间说成一句话：周一、周三上午 · 周二下午 */
function shiftText(d: Doctor) {
  const halves = { am: [] as string[], pm: [] as string[] };
  for (const s of d.shifts ?? []) halves[s.half].push(`周${WEEK[(s.weekday + 1) % 7]}`);
  return [halves.am.length && `${halves.am.join('、')}上午`, halves.pm.length && `${halves.pm.join('、')}下午`]
    .filter(Boolean)
    .join(' · ');
}

function works(d: Doctor, day: string) {
  const [y, m, dd] = day.split('-').map(Number);
  const weekday = (new Date(y, m - 1, dd).getDay() + 6) % 7; // 0 是周一，和后端一致
  return (d.shifts ?? []).some((s) => s.weekday === weekday);
}

interface FromChat {
  chatId: number | null;
  history: { role: string; text: string }[];
}

/** 这一天的号还没回来：四列时段格（几点、余几个） */
function SlotsSkeleton() {
  return (
    <Skeleton className="hl-slots">
      {Array.from({ length: 8 }, (_, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
        <Sk key={k} w="100%" h={52} r={12} />
      ))}
    </Skeleton>
  );
}

/** 挂号页还没回来：说明条、给谁约/科室两排胶囊、两张医生卡（头像、名字职称、擅长、出诊）、一排日期、时段格 */
function BookSkeleton() {
  const pills = (ws: number[]) => (
    <div className="hl-pills">
      {ws.map((w, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
        <Sk key={k} w={w} h={40} r={20} />
      ))}
    </div>
  );
  return (
    <Skeleton className="r-scroll hl-scroll hl-book">
      <div className="hl-top">
        <Sk w="92%" h={13} r={5} style={{ margin: '3px 0 7px' }} />
        <Sk w="40%" h={13} r={5} style={{ margin: '0 0 3px' }} />
      </div>
      <section className="hl-sec">
        <h3>给谁约</h3>
        {pills([80, 80])}
      </section>
      <section className="hl-sec">
        <h3>科室</h3>
        {pills([64, 80, 80, 80])}
      </section>
      <section className="hl-sec">
        <h3>医生</h3>
        <div className="hl-docs">
          {[0, 1].map((k) => (
            <div key={k} className="hl-doc">
              <Sk w={44} h={44} r="50%" />
              <span className="hl-doc-tx">
                <Sk w="62%" h={17} r={6} style={{ margin: '3px 0' }} />
                <Sk w="84%" h={13} r={5} style={{ margin: '3px 0' }} />
                <Sk w="92%" h={13} r={5} style={{ margin: '3px 0' }} />
                <Sk w="30%" h={13} r={5} style={{ margin: '3px 0' }} />
              </span>
            </div>
          ))}
        </div>
      </section>
      <section className="hl-sec">
        <h3>日期</h3>
        <div className="hl-days">
          {Array.from({ length: 6 }, (_, k) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
            <Sk key={k} w={54} h={60} r={14} />
          ))}
        </div>
        <h3>时段</h3>
        <SlotsSkeleton />
      </section>
    </Skeleton>
  );
}

/** 预约挂号（A4-42）：选给谁约、科室、医生、日期、时段；本人从症状自查过来的可以附上问诊摘要（A5-41） */
export default function Book() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const fromChat = (useLocation().state as FromChat | null) ?? null;
  const [data, reload, error] = useLoad(() => Promise.all([getMeta(), getPeople(), getDoctors()]));
  const [who, setWho] = useState<number | null>(null);
  const [dept, setDept] = useState(params.get('dept') || '全科');
  const [doctorId, setDoctorId] = useState<number | null>(null);
  const [day, setDay] = useState('');
  const autoDay = useRef(true);
  const [at, setAt] = useState('');
  const [note, setNote] = useState('');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [shareSummary, setShareSummary] = useState(false);
  const [summing, setSumming] = useState(false);
  const [busy, setBusy] = useState(false);

  const doctors = data?.[2].doctors.filter((d) => d.dept === dept) ?? [];
  const doctor = doctors.find((d) => d.id === doctorId) ?? doctors[0];
  const days = data?.[2].days ?? [];
  const [slots, , slotError] = useLoad(
    () => (doctor && day ? getSlots(doctor.id, day) : Promise.resolve([])),
    [doctor?.id, day],
  );

  // 换医生时选他出诊的第一天
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只在换医生时重选日期，日期本身变了不重跑
  useEffect(() => {
    if (!doctor) return;
    autoDay.current = true;
    if (!day || !works(doctor, day)) setDay(days.find((d) => works(doctor, d)) ?? '');
    setAt('');
  }, [doctor?.id]);

  // 自动选的那天号都约不了（今天晚了、约满了），往后挪到下一个出诊日；居民自己点的日期不挪
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只看这一天的号加载完
  useEffect(() => {
    if (!doctor || !slots || !autoDay.current || slots.some((s) => s.open)) return;
    const next = days.find((d) => d > day && works(doctor, d));
    if (next) setDay(next);
    else autoDay.current = false;
  }, [slots]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) {
    return (
      <div className="r-page hl-page">
        <NavBar title="预约挂号" />
        <BookSkeleton />
      </div>
    );
  }
  const [meta, people] = data;
  const me = people.find((p) => p.me);
  const patient = people.find((p) => p.id === who) ?? me;
  const forSelf = !patient || patient.me;
  const canAttach = forSelf && fromChat && (fromChat.chatId || fromChat.history.length > 0);

  const attach = async () => {
    if (!fromChat) return;
    setSumming(true);
    try {
      const r = await makeSummary(fromChat.chatId, fromChat.history);
      setSummary(r.summary);
      setShareSummary(false);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setSumming(false);
    }
  };

  const submit = async () => {
    if (!doctor || !day || !at || summing || busy) return;
    setBusy(true);
    try {
      await book({
        resident_id: forSelf ? undefined : patient?.id,
        doctor_id: doctor.id,
        day,
        at,
        note,
        summary: checkedVisitSummary(summary, forSelf, shareSummary),
      });
      toast('预约申请已提交，等待中心确认');
      navigate(`${BASE}/appts`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <div className="r-page hl-page">
      <NavBar title="预约挂号" />
      <div className="r-scroll hl-scroll hl-book">
        <TopNote text={`只能约${meta.center}的号，提交后中心在工作时间 2 小时内确认`} />

        {people.length > 1 && (
          <section className="hl-sec hl-in" style={stagger(0)}>
            <h3>给谁约</h3>
            <div className="hl-pills">
              {people.map((p) => (
                <button
                  type="button"
                  key={p.id}
                  className={(patient?.id === p.id ? 'on' : '') || undefined}
                  disabled={summing || busy}
                  onClick={() => {
                    setWho(p.id);
                    if (!p.me) {
                      setSummary(null);
                      setShareSummary(false);
                    }
                  }}
                >
                  {p.me ? '我自己' : p.name}
                  {p.kind === 'authorized' && <small>授权家属</small>}
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="hl-sec hl-in" style={stagger(1)}>
          <h3>科室</h3>
          <div className="hl-pills">
            {meta.depts.map((d) => (
              <button
                type="button"
                key={d}
                className={(d === dept ? 'on' : '') || undefined}
                onClick={() => {
                  setDept(d);
                  setDoctorId(null);
                }}
              >
                {d}
              </button>
            ))}
          </div>
        </section>

        <section className="hl-sec hl-in" style={stagger(2)}>
          <h3>医生</h3>
          <div className="hl-docs">
            {doctors.map((d) => (
              <button
                type="button"
                key={d.id}
                className={`hl-doc${doctor?.id === d.id ? ' on' : ''}`}
                onClick={() => setDoctorId(d.id)}
              >
                <span className="hl-doc-av" aria-hidden>
                  {d.name.slice(0, 1)}
                </span>
                <span className="hl-doc-tx">
                  <b>
                    {d.name} <small>{d.title}</small>
                    {d.family && <em>家庭医生</em>}
                  </b>
                  <small>擅长：{d.good_at}</small>
                  <small>出诊：{shiftText(d)}</small>
                </span>
                {doctor?.id === d.id && <Check size={18} className="hl-doc-ok" />}
              </button>
            ))}
          </div>
        </section>

        {doctor && (
          <section className="hl-sec hl-in" style={stagger(3)}>
            <h3>日期</h3>
            <div className="hl-days">
              {days.map((d) => (
                <button
                  type="button"
                  key={d}
                  disabled={!works(doctor, d)}
                  className={(d === day ? 'on' : '') || undefined}
                  onClick={() => {
                    autoDay.current = false;
                    setDay(d);
                    setAt('');
                  }}
                >
                  <small>{dayText(d, true)}</small>
                  <b>{Number(d.slice(8))}</b>
                </button>
              ))}
            </div>
            <h3>时段</h3>
            {slotError ? (
              <p className="hl-err">{slotError}</p>
            ) : !day ? (
              <p className="hl-muted">这周{doctor.name}医生没有出诊</p>
            ) : !slots ? (
              <SlotsSkeleton />
            ) : (
              <div className="hl-slots">
                {slots.map((s) => (
                  <button
                    type="button"
                    key={s.at}
                    disabled={!s.open}
                    className={(s.at === at ? 'on' : '') || undefined}
                    onClick={() => setAt(s.at)}
                  >
                    {s.at}
                    <small>{s.left === 0 ? '约满' : s.open ? `余 ${s.left}` : '太近'}</small>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}

        <section className="hl-sec hl-in" style={stagger(4)}>
          <h3>想跟医生说的（可不填）</h3>
          <textarea
            className="hl-note"
            rows={2}
            maxLength={200}
            value={note}
            placeholder="如：想顺便量个血压、上次的药快吃完了"
            onChange={(e) => setNote(e.target.value)}
          />
        </section>

        {canAttach && (
          <section className="hl-sec hl-in" style={stagger(5)}>
            <h3>问诊摘要</h3>
            {summary ? (
              <div className="hl-sum-card">
                <p className="hl-muted">AI 草稿可能不准。请核对、补充或移除不想提供的内容。</p>
                {Object.entries(VISIT_SUMMARY_FIELDS).map(([field, label]) => (
                  <label key={field}>
                    {label}
                    <textarea
                      className="hl-note"
                      rows={2}
                      maxLength={100}
                      disabled={busy}
                      value={summary[field] ?? ''}
                      onChange={(event) => {
                        setSummary({ ...summary, [field]: event.target.value });
                        setShareSummary(false);
                      }}
                    />
                  </label>
                ))}
                <label>
                  <input
                    type="checkbox"
                    disabled={busy}
                    checked={shareSummary}
                    onChange={(event) => setShareSummary(event.target.checked)}
                  />{' '}
                  我已核对，允许随预约提交这份摘要
                </label>
                {!shareSummary && <p className="hl-muted">未勾选也可提交预约，不会发送摘要。</p>}
                <Button
                  kind="ghost"
                  disabled={busy}
                  onClick={() => {
                    setSummary(null);
                    setShareSummary(false);
                  }}
                >
                  移除摘要
                </Button>
              </div>
            ) : (
              <Button kind="ghost" block disabled={busy} loading={summing} onClick={attach}>
                <FileText size={18} />
                从这次问诊生成摘要草稿
              </Button>
            )}
          </section>
        )}
      </div>
      <div className="hl-bar">
        <span>
          {doctor && day && at ? (
            <>
              <b>
                {dayText(day)} {at}–{slotEnd(at)}
              </b>
              <small>
                {doctor.dept} · {doctor.name}医生{patient && !patient.me ? ` · 给${patient.name}约` : ''}
              </small>
            </>
          ) : (
            <small>选好医生、日期和时段</small>
          )}
        </span>
        <Button loading={busy} disabled={!doctor || !day || !at || summing} onClick={submit}>
          提交预约
        </Button>
      </div>
    </div>
  );
}
