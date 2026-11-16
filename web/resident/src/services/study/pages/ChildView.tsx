import {
  BookMarked,
  CalendarClock,
  ChevronRight,
  Clock3,
  FileText,
  MoonStar,
  ShieldAlert,
  SlidersHorizontal,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { getOverview, type Overview, openToday, saveSettings, settingsCode } from '../api';

const time = (iso: string) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const day = (d: string) => `${Number(d.slice(5, 7))}月${Number(d.slice(8, 10))}日`;

/** 家长查看页（B4-44）：今天用了多久、最近 14 天、讲过的题、错题本、拦截次数、周报；家长控制（B4-45）。 */
export default function ChildView() {
  const id = Number(useParams().id);
  const [o, reload, error] = useLoad(() => getOverview(id), [id]);
  const [panel, setPanel] = useState<'' | 'settings' | 'today'>('');
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!o) return <ChildViewSkeleton />;
  const max = Math.max(...o.days.map((d) => d.minutes), o.child.daily_minutes);
  const todayMin = Math.round(o.today.used_seconds / 60);
  const limitMin = Math.round(o.today.limit_seconds / 60);
  const total = o.days.reduce((a, d) => a + d.minutes, 0);

  return (
    <div className="r-page">
      <NavBar title={`${o.child.nickname}的学习`} />
      <div className="r-scroll st-pad">
        <div className="st-today st-rise">
          <div>
            <small>今天</small>
            <strong>
              {todayMin}
              <em> / {limitMin} 分钟</em>
            </strong>
            <span>
              {o.today.locked ? o.today.message : `可用时段 ${o.child.window?.[0]}～${o.child.window?.[1]}`}
              {o.extra_minutes > 0 && ` · 今天加了 ${o.extra_minutes} 分钟`}
              {o.today.night_open && ' · 今晚已放开'}
            </span>
          </div>
          <span className="st-today-ring" style={{ ['--p' as string]: Math.min(1, todayMin / (limitMin || 1)) }} />
        </div>

        <div className="st-ctl">
          <button type="button" onClick={() => setPanel(panel === 'settings' ? '' : 'settings')}>
            <SlidersHorizontal size={18} />
            时长和时段
          </button>
          <button type="button" onClick={() => setPanel(panel === 'today' ? '' : 'today')}>
            <CalendarClock size={18} />
            今天加时
          </button>
        </div>
        {panel === 'settings' && (
          <Settings
            o={o}
            onDone={() => {
              setPanel('');
              reload();
            }}
          />
        )}
        {panel === 'today' && (
          <Today
            o={o}
            onDone={() => {
              setPanel('');
              reload();
            }}
          />
        )}

        <h3 className="r-sec-title">
          <Clock3 size={15} /> 最近 14 天 · 共 {total} 分钟
        </h3>
        <div className="r-card st-bars" role="img" aria-label="最近 14 天每天用了多少分钟">
          {o.days.map((d, i) => (
            <div key={d.day} className="st-col">
              <i style={{ height: `${Math.round((d.minutes / max) * 96)}px`, animationDelay: `${i * 25}ms` }} />
              <small>{i === o.days.length - 1 ? '今' : Number(d.day.slice(8))}</small>
            </div>
          ))}
        </div>

        {o.reports.length > 0 && (
          <>
            <h3 className="r-sec-title">
              <FileText size={15} /> 学习周报
            </h3>
            <div className="st-list">
              {o.reports.slice(0, 4).map((r) => (
                <Link key={r.id} to={`/s/study/child/${id}/report/${r.id}`} className="r-card st-row">
                  <span className="st-row-text">
                    <strong>
                      {r.data.week_start.slice(5).replace('-', '月')}日 ～ {r.data.week_end.slice(5).replace('-', '月')}
                      日
                    </strong>
                    <small>
                      {r.data.total_minutes} 分钟 · {r.data.questions} 道题 · 自己做出 {r.data.solved} 道
                    </small>
                  </span>
                  <ChevronRight size={18} />
                </Link>
              ))}
            </div>
          </>
        )}

        <h3 className="r-sec-title">
          <BookMarked size={15} /> 错题本
        </h3>
        {o.wrong.length === 0 ? (
          <p className="st-empty">还没有错题。</p>
        ) : (
          <div className="r-card st-wrong-sum">
            {o.wrong.map((g) => (
              <div key={g.knowledge}>
                <span className="st-ws-name">{g.knowledge}</span>
                <small>{g.subject}</small>
                <Pill tone={g.solved === g.count ? 'green' : 'orange'}>
                  {g.solved}/{g.count} 讲会
                </Pill>
              </div>
            ))}
          </div>
        )}

        <h3 className="r-sec-title">讲过的题</h3>
        {o.questions.length === 0 && <p className="st-empty">还没有讲过题。</p>}
        <div className="st-list">
          {o.questions.map((q) => (
            <Link key={q.id} to={`/s/study/child/${id}/q/${q.id}`} className="r-card st-row">
              <span className="st-row-text">
                <strong>{q.question}</strong>
                <small>
                  {time(q.created_at)} · {q.knowledge || q.subject || '还没开讲'} · 说了 {q.turn_count} 句
                  {q.source === 'similar' ? ' · 同类题' : ''}
                </small>
              </span>
              {q.solved && <Pill tone="green">做出来了</Pill>}
              <ChevronRight size={18} />
            </Link>
          ))}
        </div>

        {o.explains.length > 0 && (
          <>
            <h3 className="r-sec-title">问过的知识点</h3>
            <div className="st-chips">
              {o.explains.map((e) => (
                <span key={e.at} className="st-chip-btn static">
                  {e.topic}
                </span>
              ))}
            </div>
          </>
        )}

        <h3 className="r-sec-title">
          <ShieldAlert size={15} /> 内容安全
        </h3>
        <div className="r-card st-blocks">
          {o.blocks.count === 0 ? (
            <p>没有拦下过不当内容。</p>
          ) : (
            <>
              <p>
                拦下过 <strong>{o.blocks.count}</strong> 次（不显示原话）
              </p>
              <small>{o.blocks.recent.map(time).join('、')}</small>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/** 改时长、时段要家长手机验证码（docs/rules/children.md）。开发模式下验证码直接显示。 */
function useCode(id: number) {
  const toast = useToast();
  const [sent, setSent] = useState<{ phone: string; dev_code?: string } | null>(null);
  const [code, setCode] = useState('');
  const send = async () => {
    try {
      setSent(await settingsCode(id));
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  const field = (
    <div className="st-codebox">
      {sent ? (
        <>
          <input
            className="st-input st-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="6 位验证码"
            aria-label="验证码"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <small>
            已发到 {sent.phone}
            {sent.dev_code && `（开发模式不发短信，验证码是 ${sent.dev_code}）`}
          </small>
        </>
      ) : (
        <Button kind="ghost" block onClick={send}>
          给我的手机发验证码
        </Button>
      )}
    </div>
  );
  return { code, field, ready: code.length === 6, toast };
}

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

function Settings({ o, onDone }: { o: Overview; onDone: () => void }) {
  const s = o.settings;
  const [minutes, setMinutes] = useState(o.child.daily_minutes);
  const [start, setStart] = useState(toMin(o.child.window?.[0] ?? s.quiet[1]));
  const [end, setEnd] = useState(toMin(o.child.window?.[1] ?? s.quiet[0]));
  const [busy, setBusy] = useState(false);
  const { code, field, ready, toast } = useCode(o.child.id);
  const lo = toMin(s.quiet[1]);
  const hi = toMin(s.quiet[0]);
  const step = s.window_step;
  const save = async () => {
    setBusy(true);
    try {
      await saveSettings(o.child.id, { code, daily_minutes: minutes, window_start: hm(start), window_end: hm(end) });
      toast('改好了，马上生效');
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  const stepper = (
    label: string,
    value: string,
    dec: () => void,
    inc: () => void,
    canDec: boolean,
    canInc: boolean,
  ) => (
    <div className="st-set-row">
      <span>{label}</span>
      <div className="st-stepper small">
        <button type="button" aria-label={`${label}减`} onClick={dec} disabled={!canDec}>
          −
        </button>
        <strong>{value}</strong>
        <button type="button" aria-label={`${label}加`} onClick={inc} disabled={!canInc}>
          ＋
        </button>
      </div>
    </div>
  );
  return (
    <div className="r-card st-panel st-rise">
      {stepper(
        '每天时长',
        `${minutes} 分钟`,
        () => setMinutes(minutes - s.minutes.step),
        () => setMinutes(minutes + s.minutes.step),
        minutes > s.minutes.min,
        minutes < s.minutes.max,
      )}
      {stepper(
        '从几点',
        hm(start),
        () => setStart(start - step),
        () => setStart(start + step),
        start > lo,
        start + step < end,
      )}
      {stepper(
        '到几点',
        hm(end),
        () => setEnd(end - step),
        () => setEnd(end + step),
        end - step > start,
        end < hi,
      )}
      <p className="st-hint">
        <MoonStar size={14} /> {s.quiet[0]} 到第二天 {s.quiet[1]} 一律不能用。
      </p>
      {field}
      <Button block onClick={save} loading={busy} disabled={!ready}>
        保存
      </Button>
    </div>
  );
}

function Today({ o, onDone }: { o: Overview; onDone: () => void }) {
  const [extra, setExtra] = useState(0);
  const [night, setNight] = useState(false);
  const [busy, setBusy] = useState(false);
  const { code, field, ready, toast } = useCode(o.child.id);
  const left = o.settings.extra_max - o.extra_minutes;
  const save = async () => {
    setBusy(true);
    try {
      await openToday(o.child.id, { code, extra_minutes: extra, night_open: night });
      toast('好了，只管今天，明天恢复');
      onDone();
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <div className="r-card st-panel st-rise">
      <p className="st-hint">今天还能加 {left} 分钟。</p>
      <div className="st-chips">
        {o.settings.extra_choices.map((m) => (
          <button
            type="button"
            key={m}
            className={`st-chip-btn ${extra === m ? 'on' : ''}`}
            disabled={m > left}
            onClick={() => setExtra(extra === m ? 0 : m)}
          >
            加 {m} 分钟
          </button>
        ))}
      </div>
      <label className="st-check">
        <input type="checkbox" checked={night} onChange={(e) => setNight(e.target.checked)} />
        今天放开一次（夜里和时段外也能用，只看时长）
      </label>
      {field}
      <Button block onClick={save} loading={busy} disabled={!ready || (!extra && !night)}>
        确认
      </Button>
    </div>
  );
}

const BAR_SK = [38, 0, 52, 70, 22, 46, 64, 30, 0, 58, 80, 44, 26, 12];

/** 家长查看页的骨架：今天用时的蓝卡（字 + 进度环）、两个控制按钮照常、14 天柱状图、错题本汇总、讲过的题几行 */
function ChildViewSkeleton() {
  return (
    <div className="r-page">
      <NavBar title="学习情况" />
      <Skeleton className="r-scroll st-pad">
        <div className="st-today">
          <span className="st-sk-col" style={{ gap: 12 }}>
            <Sk w={28} h={14} />
            <Sk w={110} h={37} r={8} />
            <Sk w={150} h={14} />
          </span>
          <Sk w={68} h={68} />
        </div>
        <div className="st-ctl">
          <button type="button" disabled>
            <SlidersHorizontal size={18} />
            时长和时段
          </button>
          <button type="button" disabled>
            <CalendarClock size={18} />
            今天加时
          </button>
        </div>
        <Sk w={190} h={19} r={6} className="st-sk-title" />
        <div className="r-card st-bars">
          {BAR_SK.map((h, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的 14 根柱子
            <div key={i} className="st-col">
              <Sk w="100%" h={h + 2} r="5px 5px 2px 2px" className="st-sk-blue" style={{ maxWidth: 18 }} />
              <Sk w={12} h={11} />
            </div>
          ))}
        </div>
        <Sk w={96} h={19} r={6} className="st-sk-title" />
        <div className="st-list">
          <div className="r-card st-row">
            <span className="st-row-text st-sk-gap">
              <Sk w="52%" h={17} />
              <Sk w="64%" h={13} />
            </span>
            <Sk w={18} h={18} r={4} />
          </div>
        </div>
        <h3 className="r-sec-title">
          <BookMarked size={15} /> 错题本
        </h3>
        <div className="r-card st-wrong-sum">
          {['38%', '30%', '44%'].map((w) => (
            <div key={w}>
              <Sk w={w} h={15} />
              <span className="st-ws-name" />
              <Sk w={28} h={13} />
              <Sk w={62} h={22} r={11} className="st-sk-warm" />
            </div>
          ))}
        </div>
        <h3 className="r-sec-title">讲过的题</h3>
        <div className="st-list">
          {['80%', '68%', '74%'].map((w) => (
            <div key={w} className="r-card st-row">
              <span className="st-row-text st-sk-gap">
                <Sk w={w} h={17} />
                <Sk w="86%" h={13} />
              </span>
              <Sk w={18} h={18} r={4} />
            </div>
          ))}
        </div>
      </Skeleton>
    </div>
  );
}
