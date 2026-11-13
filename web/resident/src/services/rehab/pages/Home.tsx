import { CalendarCheck, ChevronRight, Flame, Play, Send, Shuffle, Timer, TriangleAlert } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, type CalendarDay, getPlan, getPrograms, type PlanInfo, type Progress } from '../api';
import { Figure } from '../Figure';

const RING = 2 * Math.PI * 34;
const WEEK = ['日', '一', '二', '三', '四', '五', '六'];

/** 方案库：没在练时显示，点进去看动作再开始 */
function Library({ title }: { title: string }) {
  const [data, reload, error] = useLoad(getPrograms, []);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <LibrarySkeleton />;
  return (
    <>
      <h3 className="r-sec-title">{title}</h3>
      <ul className="rh-lib">
        {data.programs.map((p) => (
          <li key={p.key}>
            <Link to={`${BASE}/program/${p.key}`} className="rh-lib-row">
              <div>
                <b>{p.name}</b>
                <small>{p.for}</small>
                <span className="rh-lib-meta">
                  {p.count} 个动作 · 每周 {p.days_per_week} 天 · {p.weeks} 周
                </span>
              </div>
              <ChevronRight size={18} />
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}

function dayClass(d: CalendarDay, today: string) {
  if (d.before_start) return 'pre';
  if (d.complete) return 'full';
  if (d.done) return 'part';
  return d.date === today ? 'today' : 'miss';
}

/** 最近 28 天：练全了深色、练了一部分浅色、没练灰框、开始前空着 */
function Calendar({ days }: { days: CalendarDay[] }) {
  const today = days[days.length - 1]?.date ?? '';
  const pad = days.length ? new Date(`${days[0].date}T00:00:00`).getDay() : 0;
  return (
    <div className="r-card rh-cal">
      <div className="rh-cal-head">
        <h3>
          <CalendarCheck size={18} />
          最近 4 周
        </h3>
        <div className="rh-cal-legend">
          <span>
            <i className="full" />
            练全了
          </span>
          <span>
            <i className="part" />
            练了一部分
          </span>
          <span>
            <i className="miss" />
            没练
          </span>
        </div>
      </div>
      <div className="rh-cal-grid">
        {WEEK.map((w) => (
          <span key={w} className="rh-cal-wk">
            {w}
          </span>
        ))}
        {Array.from({ length: pad }, (_, i) => `pad-${i}`).map((k) => (
          <span key={k} />
        ))}
        {days.map((d) => (
          <span
            key={d.date}
            className={`rh-cal-day ${dayClass(d, today)}${d.date === today ? ' now' : ''}`}
            title={d.pain !== null ? `疼痛 ${d.pain} 分` : undefined}
          >
            {Number(d.date.slice(8))}
          </span>
        ))}
      </div>
    </div>
  );
}

function Hero({ name, progress }: { name: string; progress: Progress }) {
  const ratio = progress.rate / 100;
  return (
    <section className="rh-hero">
      <div className="rh-ring" role="img" aria-label={`完成率 ${progress.rate}%`}>
        <svg viewBox="0 0 80 80" aria-hidden>
          <circle cx="40" cy="40" r="34" className="rh-ring-bg" />
          <circle
            cx="40"
            cy="40"
            r="34"
            className="rh-ring-fg"
            strokeDasharray={RING}
            style={{ strokeDashoffset: RING * (1 - ratio) } as CSSProperties}
          />
        </svg>
        <span>
          <b>{progress.rate}</b>
          <small>%</small>
        </span>
      </div>
      <div className="rh-hero-tx">
        <small>
          {name} · 第 {progress.day_no} 天
        </small>
        <h2>{progress.done_today ? '今天练过了' : '今天还没练'}</h2>
        <div className="rh-hero-stats">
          <span>
            <Flame size={14} />
            连续 {progress.streak} 天
          </span>
          <span>
            <Timer size={14} />共 {progress.minutes} 分钟
          </span>
        </div>
        <p>
          应练 {progress.expected_days} 天，练了 {progress.done_days} 天
          {progress.pain_last !== null ? ` · 上次疼痛 ${progress.pain_last} 分` : ''}
        </p>
      </div>
    </section>
  );
}

function Current({ info }: { info: PlanInfo }) {
  const navigate = useNavigate();
  const plan = info.plan;
  const progress = info.progress;
  if (!plan || !progress) return null;
  return (
    <>
      <Hero name={plan.program.name} progress={progress} />
      {progress.pain_stop && (
        <div className="rh-stop" role="alert">
          <TriangleAlert size={22} />
          <div>
            <b>上次练完疼到 {progress.pain_last} 分，先停一停</b>
            <small>先别练了，联系您的康复师或医生问问，看要不要调整动作；疼得厉害请及时就医。</small>
          </div>
        </div>
      )}
      <div className="rh-main-act">
        <Button block onClick={() => navigate(`${BASE}/train`)}>
          <Play size={18} />
          {progress.done_today ? '再练一次' : '开始今天的训练'}
        </Button>
      </div>
      <Calendar days={progress.calendar} />
      <div className="rh-links">
        <Link to={`${BASE}/program/${plan.program.key}`} className="rh-link">
          <Figure pose={plan.program.exercises[0]?.pose ?? 'standing'} size={42} />
          <span>
            <b>看动作要领</b>
            <small>{plan.program.count} 个动作</small>
          </span>
          <ChevronRight size={18} />
        </Link>
        <Link to={`${BASE}/share`} className="rh-link">
          <span className="rh-link-ic">
            <Send size={20} />
          </span>
          <span>
            <b>给康复师看</b>
            <small>生成训练记录摘要和查看链接</small>
          </span>
          <ChevronRight size={18} />
        </Link>
      </div>
      {info.recent && info.recent.length > 0 && (
        <>
          <h3 className="r-sec-title">最近练的</h3>
          <ul className="rh-recent">
            {info.recent.slice(0, 5).map((s) => (
              <li key={s.id}>
                <span>{s.day.slice(5).replace('-', '月')}日</span>
                <span>
                  {s.exercises.filter((e) => e.done).length}/{plan.program.count} 个动作 · {Math.round(s.seconds / 60)}{' '}
                  分钟
                </span>
                <span className={s.pain >= (info.pain_stop ?? 7) ? 'bad' : ''}>疼 {s.pain} 分</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="rh-switch">
        <Shuffle size={16} />
        想换个方案？从下面选一个，开始后原来的记录还在
      </div>
      <Library title="换个方案" />
    </>
  );
}

export default function Home() {
  const [info, reload, error] = useLoad(getPlan, []);
  return (
    <div className="r-page rh-page">
      <NavBar title="康复训练" />
      <div className="r-scroll rh-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !info ? (
          <HomeSkeleton />
        ) : info.plan ? (
          <Current info={info} />
        ) : (
          <>
            <section className="r-card rh-intro">
              <h2>在家跟着练，进度康复师看得到</h2>
              <p>选一个和您情况对得上的方案，每个动作都有要领和注意事项，练完打卡、记一下疼不疼。</p>
            </section>
            <Library title="选一个康复方案" />
          </>
        )}
        <p className="rh-note">
          <TriangleAlert size={16} />
          {info?.disclaimer ?? '动作指导仅供参考，不替代医生诊断和康复师当面指导'}
        </p>
      </div>
    </div>
  );
}

/** 方案库：分段标题 + 三张方案卡（名称、适合谁两行、动作数/周期一行、右箭头） */
function LibrarySkeleton() {
  return (
    <Skeleton>
      <h3 className="r-sec-title">
        <Sk w={96} h={19} r={6} />
      </h3>
      <ul className="rh-lib">
        {['46%', '38%', '52%'].map((w) => (
          <li key={w}>
            <div className="rh-lib-row">
              <div>
                <Sk w={w} h={17} r={6} />
                <SkText widths={['92%', '58%']} size={14} gap={9} style={{ marginTop: 9 }} />
                <Sk w="50%" h={12} style={{ marginTop: 9 }} />
              </div>
              <Sk w={10} h={18} r={3} />
            </div>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}

/** 正在练：进度卡（圆环 + 方案名/今天练没练/两枚统计/应练几天）、开始按钮、四周打卡日历、两个入口 */
function HomeSkeleton() {
  return (
    <Skeleton>
      <section className="rh-hero">
        <Sk w={88} h={88} r="50%" />
        <div className="rh-hero-tx">
          <Sk w="58%" h={12} />
          <Sk w="48%" h={19} r={6} style={{ marginTop: 8 }} />
          <div className="rh-hero-stats">
            <Sk w={78} h={24} r={12} />
            <Sk w={82} h={24} r={12} />
          </div>
          <Sk w="70%" h={12} style={{ marginTop: 12 }} />
        </div>
      </section>
      <div className="rh-main-act">
        <Sk w="100%" h={44} r={12} />
      </div>
      <div className="r-card rh-cal">
        <div className="rh-cal-head">
          <Sk w={92} h={18} r={6} />
          <Sk w={170} h={12} />
        </div>
        <div className="rh-cal-grid">
          {Array.from({ length: 42 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格
            <Sk key={i} r={8} style={{ aspectRatio: '1', height: 'auto' }} className={i < 7 ? 'rh-sk-wk' : ''} />
          ))}
        </div>
      </div>
      <div className="rh-links">
        {['42%', '36%'].map((w) => (
          <div key={w} className="rh-link">
            <Sk w={42} h={42} r={10} />
            <span>
              <Sk w={w} h={17} r={6} />
              <Sk w="60%" h={12} style={{ marginTop: 7 }} />
            </span>
            <Sk w={10} h={18} r={3} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
