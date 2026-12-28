import { Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AppleChipGroup, Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { AppleDatePicker } from '../../../components/ApplePickers';
import { BillsHeader } from '../../bills/BillsUi';
import {
  addMed,
  BEDTIME,
  type Clashes,
  COURSES,
  type Course,
  checkClashes,
  DEFAULT_TIMES,
  DOSE_UNITS,
  getScan,
  type Scan,
  TIMINGS,
  type Usage,
} from '../api';
import { usePatient } from '../patient';
import { BASE } from './Home';
import { SLOT_KEYS, TimeField } from './TimeField';

/** 说明书上的「饭后」「餐中或餐后」→ 规则里的选项；认不出的留「不限」让居民选 */
function timingOf(text: string): string {
  if (/睡前/.test(text)) return 'bedtime';
  if (/空腹|晨起/.test(text)) return 'empty';
  if (/餐中|随餐|进餐时|饭时/.test(text)) return 'with_meal';
  if (/饭前|餐前/.test(text)) return 'before_meal';
  if (/饭后|餐后/.test(text)) return 'after_meal';
  return '';
}

interface Draft {
  name: string;
  spec: string;
  route: string;
  dose: number | null;
  unit: string;
  n: number;
  timing: string;
  asNeeded: boolean;
  course: Course;
  endDate: string;
  note: string;
  times: string[] | null; // null = 按一天几次排默认时间
}

function fromUsage(u: Usage | undefined, base: Draft): Draft {
  if (!u) return base;
  return {
    ...base,
    dose: u.dose_min,
    unit: DOSE_UNITS.includes(u.unit) ? u.unit : base.unit,
    n: u.times_min ?? base.n,
    timing: timingOf(u.timing),
    times: null,
  };
}

function initial(s: Scan | undefined): Draft {
  const empty: Draft = {
    name: '',
    spec: '',
    route: '',
    dose: 1,
    unit: '片',
    n: 1,
    timing: '',
    asNeeded: false,
    course: 'long',
    endDate: '',
    note: '',
    times: null,
  };
  if (!s) return empty;
  const r = s.result;
  return fromUsage(r.usages[0], { ...empty, name: r.name, spec: r.spec, route: r.route, asNeeded: r.as_needed });
}

function defaultTimes(d: Draft) {
  return d.n === 1 && d.timing === 'bedtime' ? [BEDTIME] : DEFAULT_TIMES[d.n];
}

const range = (min: number | null, max: number | null, unit: string) =>
  min === null ? '' : min === max ? `${min}${unit}` : `${min}～${max}${unit}`;

function todayIso() {
  return new Date().toLocaleDateString('sv-SE');
}

/**
 * 核对确认（原型 A1-52「确认用法」「提醒设置」）：识别结果只是草稿，居民改好、点确认才建药和提醒（A2-51）。
 * 药名一变就和在吃的药对配伍（A3-39），对上的提示先问医生或药师，不拦着加。
 */
function ConfirmForm({ s }: { s?: Scan }) {
  const { id, qs } = usePatient();
  const navigate = useNavigate();
  const toast = useToast();
  const [d, setD] = useState<Draft>(() => initial(s));
  const [usage, setUsage] = useState(0);
  const [clash, setClash] = useState<Clashes>();
  const [clashErr, setClashErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const times = d.times ?? defaultTimes(d);
  const usages = s?.result.usages ?? [];

  const name = d.name.trim();
  useEffect(() => {
    if (!name) {
      setClash(undefined);
      return;
    }
    let alive = true;
    const t = window.setTimeout(() => {
      checkClashes(name, d.route, id).then(
        (c) => {
          if (!alive) return;
          setClash(c);
          setClashErr('');
        },
        (e: Error) => alive && setClashErr(e.message),
      );
    }, 400);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [name, d.route, id]);

  const hint = useMemo(() => {
    if (!s) return '';
    const r = s.result;
    if (!r.readable) return '这张没认清楚，请对照药盒自己填，或者回去重拍一张。';
    if (r.see_leaflet) return '药盒上只写了「详见说明书」或「遵医嘱」，请照说明书或医生说的填每次多少、一天几次。';
    return '';
  }, [s]);

  const submit = () => {
    setBusy(true);
    addMed({
      resident_id: id,
      scan_id: s?.id,
      name,
      spec: d.spec,
      route: d.route,
      dose: d.dose,
      dose_unit: d.dose === null ? '' : d.unit,
      times_per_day: d.asNeeded ? null : d.n,
      timing: d.timing,
      as_needed: d.asNeeded,
      note: d.note,
      times: d.asNeeded ? null : times,
      course: d.course,
      end_date: d.course === 'date' ? d.endDate || null : null,
    }).then(
      () => {
        toast(d.asNeeded ? '已加上' : '已加上，到点提醒');
        navigate(`${BASE}${qs}`, { replace: true });
      },
      (e: Error) => {
        setBusy(false);
        toast(e.message, 'err');
      },
    );
  };

  const hasClash = !!clash?.items.length;
  return (
    <div className="r-page bl-page md-page">
      <BillsHeader title={s ? '核对药品' : '手动加药'} />
      <div className="r-scroll md-scroll">
        {s && (
          <div className="r-card md-ai">
            <b>
              <Emoji e="✨" size={17} />
              {s.label} · 请对照药盒核对{s.source === 'chat' ? '，确认后才开始提醒' : ''}
            </b>
            {s.result.usage_text && (
              <p>
                {s.source === 'chat' ? '对话里说的是' : '药盒上写的是'}：{s.result.usage_text}
              </p>
            )}
            <small>{s.disclaimer}</small>
          </div>
        )}
        {hint && <p className="md-warn-line">{hint}</p>}
        {hasClash && clash && (
          <div className="md-clash" role="alert">
            <h4>
              <Emoji e="⚠️" size={19} />
              {clash.advice}
            </h4>
            {clash.items.map((c) => (
              <p key={c.pair}>
                和{id ? '' : '您'}在吃的<b>{c.with_name}</b>一起吃：{c.risk}
              </p>
            ))}
            <p>这个药要是医生开的，医生可能已经考虑过，可以照常加；要是自己买的，先问问再吃。</p>
            <small>
              配伍知识 {clash.items.map((c) => c.pair).join('、')}
              {clash.reviewed ? '' : ' · 还没经卫生服务中心医生审核'}
            </small>
          </div>
        )}
        {clashErr && <p className="md-warn-line">配伍没查成：{clashErr}</p>}

        <div className="r-card md-form">
          <label className="md-fr">
            <span>药名</span>
            <input
              value={d.name}
              maxLength={60}
              placeholder="药盒上最大的那个药名"
              onChange={(e) => set({ name: e.target.value })}
            />
          </label>
          <label className="md-fr">
            <span>规格</span>
            <input
              value={d.spec}
              maxLength={60}
              placeholder="如 0.5mg×20片（选填）"
              onChange={(e) => set({ spec: e.target.value })}
            />
          </label>
          {usages.length > 1 && (
            <div className="md-fr col">
              <span>药盒上写了 {usages.length} 种用法，选一种</span>
              <AppleChipGroup
                options={usages.map((u, i) => ({
                  value: String(i),
                  label: `${u.who || `用法 ${i + 1}`}：一次${range(u.dose_min, u.dose_max, u.unit)}，一日${range(u.times_min, u.times_max, '次')}`,
                }))}
                value={String(usage)}
                onChange={(v) => {
                  const i = Number(v);
                  setUsage(i);
                  setD((x) => fromUsage(usages[i], x));
                }}
                ariaLabel="选择用法"
                variant="chips"
                layout="wrap"
              />
            </div>
          )}
          <div className="md-fr col">
            <span>每次吃</span>
            <div className="md-dose-in">
              <div className="md-step">
                <button
                  aria-label="少一点"
                  disabled={d.dose === null || d.dose <= 0.5}
                  onClick={() => d.dose !== null && set({ dose: d.dose - (d.dose > 1 ? 1 : 0.5) })}
                >
                  <Minus size={18} />
                </button>
                <b>{d.dose === null ? '适量' : d.dose}</b>
                <button
                  aria-label="多一点"
                  onClick={() => set({ dose: d.dose === null ? 1 : d.dose + (d.dose < 1 ? 0.5 : 1) })}
                >
                  <Plus size={18} />
                </button>
              </div>
              <select
                value={d.unit}
                aria-label="单位"
                onChange={(e) => set({ unit: e.target.value })}
                disabled={d.dose === null}
              >
                {DOSE_UNITS.map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
              <button
                className={`md-chip-s${d.dose === null ? ' on' : ''}`}
                onClick={() => set({ dose: d.dose === null ? 1 : null })}
              >
                适量
              </button>
            </div>
          </div>
          <div className="md-fr col">
            <span>每天几次</span>
            <AppleChipGroup
              options={[
                ...[...new Set([1, 2, 3, 4, d.n])].map((n) => ({ value: String(n), label: `${n} 次` })),
                { value: 'prn', label: '必要时吃' },
              ]}
              value={d.asNeeded ? 'prn' : String(d.n)}
              onChange={(v) => {
                if (v === 'prn') set({ asNeeded: true });
                else set({ n: Number(v), asNeeded: false, times: null });
              }}
              ariaLabel="每天几次"
              variant="chips"
              layout="wrap"
            />
          </div>
          <div className="md-fr col">
            <span>什么时候吃</span>
            <AppleChipGroup
              options={Object.entries(TIMINGS).map(([k, v]) => ({ value: k, label: v }))}
              value={d.timing}
              onChange={(timing) => set({ timing, times: null })}
              ariaLabel="什么时候吃"
              variant="chips"
              layout="wrap"
            />
          </div>
        </div>

        {d.asNeeded ? (
          <p className="md-sub md-pad">必要时吃的药只记下来，不定时提醒。</p>
        ) : (
          <>
            <h3 className="r-sec-title">每天几点提醒</h3>
            <div className="r-card md-times">
              {times.map((t, i) => (
                <TimeField
                  key={SLOT_KEYS[i]}
                  label={`第 ${i + 1} 次`}
                  value={t}
                  onChange={(v) => set({ times: times.map((x, j) => (j === i ? v : x)) })}
                />
              ))}
            </div>
            <h3 className="r-sec-title">吃多久</h3>
            <div className="r-card md-form">
              <AppleChipGroup
                options={(Object.keys(COURSES) as Course[]).map((k) => ({ value: k, label: COURSES[k] }))}
                value={d.course}
                onChange={(course) => set({ course })}
                ariaLabel="吃多久"
                variant="chips"
                layout="wrap"
              />
              {d.course === 'box' && <p className="md-sub">按规格算一盒能吃几天，吃完就不再提醒。</p>}
              {d.course === 'date' && (
                <div className="md-fr">
                  <span>吃到哪天</span>
                  <AppleDatePicker
                    min={todayIso()}
                    value={d.endDate}
                    onChange={(v) => set({ endDate: v })}
                    ariaLabel="吃到哪天"
                  />
                </div>
              )}
            </div>
          </>
        )}
        <div className="r-card md-form">
          <label className="md-fr">
            <span>备注</span>
            <input
              value={d.note}
              maxLength={200}
              placeholder="如 降血压（选填）"
              onChange={(e) => set({ note: e.target.value })}
            />
          </label>
        </div>
        <p className="md-sub md-pad">认错了直接改。吃法以说明书和医生说的为准，AI 只是帮您录入。</p>
      </div>
      <div className="md-actions">
        {hasClash && (
          <Button kind="ghost" disabled={busy} onClick={() => navigate(`${BASE}${qs}`, { replace: true })}>
            先不加
          </Button>
        )}
        <Button disabled={!name} loading={busy} onClick={submit}>
          {hasClash ? '问过了，加上' : '没问题，加上'}
        </Button>
      </div>
    </div>
  );
}

/** 确认页入口：拍药盒识别完带着识别结果进来；管家对话里记下的药（D-121）带 ?draft=编号，先取回草稿再预填。 */
/** 认出来的结果还没回来：AI 识别说明卡（一行标题、药盒上写的、免责说明）+ 核对表（药名、规格、每次吃、每天几次、什么时候吃） */
function DraftSkeleton() {
  const chips = (ws: number[]) => (
    <div className="md-chips">
      {ws.map((w, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
        <Sk key={k} w={w} h={38} r={19} />
      ))}
    </div>
  );
  return (
    <Skeleton>
      <div className="r-card md-ai">
        <Sk w="74%" h={15} r={5} style={{ margin: '3px 0' }} />
        <Sk w="92%" h={15} r={5} style={{ marginTop: 12 }} />
        <Sk w="60%" h={15} r={5} style={{ marginTop: 8 }} />
        <Sk w="88%" h={13} r={5} style={{ marginTop: 12 }} />
        <Sk w="40%" h={13} r={5} style={{ marginTop: 7 }} />
      </div>
      <div className="r-card md-form">
        {['药名', '规格'].map((k) => (
          <div key={k} className="md-fr">
            <span>{k}</span>
            <Sk w={k === '药名' ? '52%' : '38%'} h={17} r={6} />
          </div>
        ))}
        <div className="md-fr col">
          <span>每次吃</span>
          <div className="md-chips">
            <Sk w={124} h={40} r={12} />
            <Sk w={68} h={38} r={19} />
            <Sk w={62} h={38} r={19} />
          </div>
        </div>
        <div className="md-fr col">
          <span>每天几次</span>
          {chips([62, 62, 62, 62])}
        </div>
        <div className="md-fr col">
          <span>什么时候吃</span>
          {chips([62, 62, 62, 62])}
        </div>
      </div>
    </Skeleton>
  );
}

export default function Confirm() {
  const state = (useLocation().state as { scan?: Scan } | null)?.scan;
  const [params] = useSearchParams();
  const draft = state ? '' : (params.get('draft') ?? '');
  const [loaded, reload, error] = useLoad(() => (draft ? getScan(draft) : Promise.resolve(undefined)), [draft]);
  if (!draft) return <ConfirmForm s={state} />;
  if (error)
    return (
      <div className="r-page bl-page md-page">
        <BillsHeader title="核对药品" />
        <div className="r-scroll md-scroll">
          <ErrorState message={error} onRetry={reload} />
        </div>
      </div>
    );
  if (!loaded)
    return (
      <div className="r-page bl-page md-page">
        <BillsHeader title="核对药品" />
        <div className="r-scroll md-scroll">
          <DraftSkeleton />
        </div>
      </div>
    );
  return <ConfirmForm key={loaded.id} s={loaded} />;
}
