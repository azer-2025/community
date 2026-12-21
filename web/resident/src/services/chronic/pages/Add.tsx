import { Camera, Phone } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { AppleDateTimePicker } from '../../../components/ApplePickers';
import { BillsHeader } from '../../bills/BillsUi';
import {
  addReading,
  BASE,
  getRules,
  KIND_NAMES,
  KIND_UNITS,
  KINDS,
  type Kind,
  type Prefill,
  type Reading,
  TONE,
} from '../api';
import { usePatient } from '../patient';

/** datetime-local 要的「本地时间」：2026-11-12T08:05 */
function localNow() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

const num = (s: string) => (s.trim() === '' ? null : Number(s));

/** 存好以后：显示级别和建议；危急的醒目提示打 120 */
function Result({ r, onMore }: { r: Reading; onMore: () => void }) {
  const { qs, amp } = usePatient();
  const bad = r.level === 'warn' || r.level === 'urgent';
  return (
    <div className="r-scroll cr-scroll">
      <section className={`cr-result ${r.level}`}>
        <Emoji e={bad ? '⚠️' : '✅'} size={38} />
        <h2>记好了</h2>
        <p className="cr-result-v">
          {r.kind_name} {r.text}
        </p>
        <Pill tone={TONE[r.level]}>{r.level_name || r.level_text}</Pill>
        {r.advice && <p className="cr-result-advice">{r.advice}</p>}
        {r.notified > 1 && <small>已发起授权家属提醒，送达情况需另行确认</small>}
      </section>
      {r.level === 'urgent' && (
        <a className="r-btn danger block cr-120" href="tel:120">
          <Phone size={20} />
          不舒服就打 120
        </a>
      )}
      <div className="cr-result-btns">
        <Button kind="ghost" onClick={onMore}>
          再记一笔
        </Button>
        <Link className="r-btn" to={`${BASE}/${qs}`} replace>
          回首页
        </Link>
      </div>
      <Link className="r-btn ghost block" to={`${BASE}/trend?kind=${r.kind}${amp}`}>
        查看同项历史记录
      </Link>
      <p className="cr-note">
        <Emoji e="⚠️" size={17} />
        分级只用来提醒您留意和复测，仅供参考，不替代医生诊断。
      </p>
    </div>
  );
}

export default function Add() {
  const { id, qs, amp } = usePatient();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const prefill = (useLocation().state as { prefill?: Prefill } | null)?.prefill;
  const initKind = (prefill?.kind ?? params.get('kind') ?? 'bp') as Kind;
  const [rules, reload, error] = useLoad(getRules, []);
  const [kind, setKind] = useState<Kind>(KINDS.includes(initKind) ? initKind : 'bp');
  const [v1, setV1] = useState(prefill?.value != null ? String(prefill.value) : '');
  const [v2, setV2] = useState(prefill?.value2 != null ? String(prefill.value2) : '');
  const [pulse, setPulse] = useState(prefill?.pulse != null ? String(prefill.pulse) : '');
  const [context, setContext] = useState('fasting');
  const [when, setWhen] = useState(localNow);
  const [note, setNote] = useState('');
  const [source, setSource] = useState<'manual' | 'photo'>(prefill?.source ?? 'manual');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Reading>();

  const switchKind = (k: Kind) => {
    setKind(k);
    setV1('');
    setV2('');
    setPulse('');
    setSource('manual');
    navigate(`${BASE}/add?kind=${k}${amp}`, { replace: true });
  };

  const ready = v1.trim() !== '' && (kind !== 'bp' || v2.trim() !== '');
  const save = () => {
    setBusy(true);
    addReading({
      resident_id: id,
      kind,
      value: num(v1),
      value2: kind === 'bp' ? num(v2) : null,
      pulse: kind === 'bp' ? num(pulse) : null,
      context: kind === 'glucose' ? context : '',
      measured_at: new Date(when).toISOString(),
      source,
      note,
    }).then(
      (r) => {
        setBusy(false);
        setDone(r);
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };

  if (done) {
    return (
      <div className="r-page cr-page bl-page">
        <BillsHeader title="记一笔" />
        <Result
          r={done}
          onMore={() => {
            setDone(undefined);
            setV1('');
            setV2('');
            setPulse('');
            setNote('');
            setWhen(localNow());
            setSource('manual');
          }}
        />
      </div>
    );
  }

  const range = (f: string) => (rules ? `${rules.ranges[f][0]}～${rules.ranges[f][1]}` : '');
  const field = (label: string, value: string, set: (s: string) => void, hint: string, decimal = false) => (
    <label className="cr-field">
      <span>{label}</span>
      <input
        inputMode={decimal ? 'decimal' : 'numeric'}
        value={value}
        placeholder={hint}
        onChange={(e) => set(e.target.value.replace(decimal ? /[^\d.]/g : /\D/g, ''))}
      />
    </label>
  );

  return (
    <div className="r-page cr-page bl-page">
      <BillsHeader title="记一笔" />
      <div className="r-scroll cr-scroll">
        <div className="cr-tabs" role="tablist">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={k === kind}
              className={k === kind ? 'on' : ''}
              onClick={() => switchKind(k)}
            >
              {KIND_NAMES[k]}
            </button>
          ))}
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !rules ? (
          <AddSkeleton kind={kind} />
        ) : (
          <>
            {source === 'photo' && (
              <p className="cr-ai">
                <Pill tone="blue">AI 识别</Pill>
                数字是从照片认出来的，请对照屏幕核对，不对就改一下
              </p>
            )}
            <section className="r-card cr-form">
              {kind === 'bp' && (
                <>
                  {field('高压（收缩压）', v1, setV1, range('systolic'))}
                  {field('低压（舒张压）', v2, setV2, range('diastolic'))}
                  {field('脉搏（可不填）', pulse, setPulse, range('hr'))}
                </>
              )}
              {kind === 'glucose' && (
                <>
                  {field('血糖', v1, setV1, range('glucose'), true)}
                  <div className="cr-field">
                    <span>什么时候测的</span>
                    <div className="cr-chips">
                      {Object.entries(rules.contexts).map(([k, name]) => (
                        <button
                          key={k}
                          type="button"
                          className={k === context ? 'on' : ''}
                          onClick={() => setContext(k)}
                        >
                          {name}
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
              {kind === 'hr' && field('心率', v1, setV1, range('hr'))}
              {kind === 'weight' && field('体重', v1, setV1, range('weight'), true)}
              <p className="cr-unit">单位：{KIND_UNITS[kind]}</p>
              <div className="cr-field">
                <span>测量时间</span>
                <AppleDateTimePicker value={when} max={localNow()} onChange={setWhen} ariaLabel="测量时间" />
              </div>
              <label className="cr-field">
                <span>备注（可不填）</span>
                <input
                  value={note}
                  maxLength={100}
                  placeholder="如：刚运动完、忘了吃药"
                  onChange={(e) => setNote(e.target.value)}
                />
              </label>
            </section>
            {kind === 'bp' && source === 'manual' && (
              <Link className="cr-link" to={`${BASE}/scan${qs}`}>
                <Camera size={18} />
                懒得输？拍一下血压计屏幕
              </Link>
            )}
          </>
        )}
      </div>
      <div className="cr-actions">
        <Button block disabled={!ready || !rules} loading={busy} onClick={save}>
          保存
        </Button>
      </div>
    </div>
  );
}

/** 一个输入项的骨架：标题照常，输入框灰一块 */
function SkField({ label }: { label: string }) {
  return (
    <div className="cr-field">
      <span>{label}</span>
      <Sk w="100%" h={44} r={12} />
    </div>
  );
}

/** 记一笔骨架：按当前指标画表单卡（血压三个数 / 血糖一个数 + 测量时机三个胶囊 / 心率、体重一个数），单位一行，测量时间、备注两项（各项标题照常显示） */
function AddSkeleton({ kind }: { kind: Kind }) {
  return (
    <Skeleton>
      <section className="r-card cr-form">
        {kind === 'bp' && (
          <>
            <SkField label="高压（收缩压）" />
            <SkField label="低压（舒张压）" />
            <SkField label="脉搏（可不填）" />
          </>
        )}
        {kind === 'glucose' && (
          <>
            <SkField label="血糖" />
            <div className="cr-field">
              <span>什么时候测的</span>
              <div className="cr-chips">
                {[62, 110, 62].map((w, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块
                  <Sk key={i} w={w} h={36} r={18} />
                ))}
              </div>
            </div>
          </>
        )}
        {kind === 'hr' && <SkField label="心率" />}
        {kind === 'weight' && <SkField label="体重" />}
        <p className="cr-unit">单位：{KIND_UNITS[kind]}</p>
        <SkField label="测量时间" />
        <SkField label="备注（可不填）" />
      </section>
    </Skeleton>
  );
}
