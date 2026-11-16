import { Check, ChevronRight } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText } from '../../../components';
import { type Course, listCourses } from '../opc-api';
import { lookOf, tint } from './look';
import { OPC } from './Pane';

const CN = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  month: 'numeric',
  day: 'numeric',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** 开课时间拆开：月、日、周几、几点（按北京时间） */
export function startParts(iso: string) {
  const p = Object.fromEntries(CN.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return { month: p.month, day: p.day, weekday: p.weekday, time: `${p.hour}:${p.minute}` };
}

/** 开课时间：「11月19日 周三 19:00」 */
export function startText(iso: string) {
  const p = startParts(iso);
  return `${p.month}月${p.day}日 ${p.weekday} ${p.time}`;
}

/** 价钱：免费课写「免费」 */
export const priceText = (c: Course) => (c.free ? '免费' : `¥${c.price}`);

/** 名额状态：我报了 / 截止了 / 报满了 / 还剩几位 */
export function seatText(c: Course) {
  if (c.mine) return '已报名';
  if (c.closed) return '已截止';
  if (c.left === 0) return '已报满';
  return c.left <= 5 ? `仅剩 ${c.left} 位` : `还剩 ${c.left} 位`;
}

/** 浅色方块里的 emoji：分类图标、头图都用它 */
export function Emo({ e, className = '' }: { e: string; className?: string }) {
  return (
    <span className={`op-emo ${className}`} aria-hidden>
      {e}
    </span>
  );
}

const ALL = 'all';

/**
 * 「技能培训」一栏（D-144）：社区开的接单培训课——怎么开主页、怎么报价，也教上手快的活。
 * 顶上暖色头卡写学了能干什么、几门课几人报；报了课的显示一张「我报的课」日历票；一排 emoji 分类可以筛；
 * 下面按开课时间排的课，点进去看大纲、报名。学费开课当天现场交。
 */
export function TrainPane() {
  const [list, setList] = useState<Course[]>();
  const [error, setError] = useState('');
  const [field, setField] = useState(ALL);
  const nav = useNavigate();
  const load = useCallback(() => {
    setError('');
    listCourses().then(setList, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const fields = useMemo(() => {
    const seen = new Map<string, string>();
    for (const c of list ?? []) if (!seen.has(c.field)) seen.set(c.field, c.field_name);
    return [...seen];
  }, [list]);
  const shown = field === ALL ? list : list?.filter((c) => c.field === field);
  const next = list?.find((c) => c.mine);
  const open = (c: Course) => nav(`${OPC}/course/${c.id}`);

  return (
    <>
      <section className="op-tr-hero">
        <div className="op-tr-hero-tx">
          <h2>
            学门手艺
            <br />
            在家门口接单
          </h2>
          <p>社区开的接单课，学完就能在「接单赚钱」开主页</p>
          <div className="op-tr-nums">
            {list ? (
              <>
                <span>
                  <b>{list.length}</b> 门课在招
                </span>
                <span>
                  <b>{list.reduce((n, c) => n + c.enrolled, 0)}</b> 位邻居报了
                </span>
              </>
            ) : (
              <Sk w={170} h={18} r={6} />
            )}
          </div>
        </div>
        <div className="op-tr-art" aria-hidden>
          <Emo e="🎓" className="a1" />
          <Emo e="🔧" className="a2" />
          <Emo e="🧁" className="a3" />
          <Emo e="📸" className="a4" />
        </div>
      </section>

      {next && <NextTicket c={next} onOpen={() => open(next)} />}

      {list && fields.length > 1 && (
        <nav className="op-tr-cats">
          {[[ALL, '全部课程'] as [string, string], ...fields].map(([f, name], i) => {
            const look = f === ALL ? { color: '#ff8a3d', emoji: '📚' } : lookOf(f);
            return (
              <button
                key={f}
                type="button"
                className={field === f ? 'on' : ''}
                style={{ ...tint(look.color), '--i': i } as CSSProperties}
                onClick={() => setField(f)}
              >
                <Emo e={look.emoji} />
                <span>{f === 'other' ? '接单入门' : name}</span>
              </button>
            );
          })}
        </nav>
      )}

      <div className="op-sec-h">
        <h2>近期开课</h2>
        {list && <small>学费开课当天现场交</small>}
      </div>
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="op-list">
        {!list && !error && <CourseCardsSkeleton />}
        {list?.length === 0 && <p className="cm-empty">这阵子还没排课，排好了会发通知</p>}
        {shown?.map((c, i) => (
          <CourseCard key={c.id} c={c} i={i} onOpen={() => open(c)} />
        ))}
      </div>
      {list && list.length > 0 && <div className="cm-end">课由社区运营排，有想学的手艺可以在「找人帮忙」里说</div>}
    </>
  );
}

/** 「我报的课」：左边撕票样式的日历块（几月几号周几），右边课名、几点、在哪上 */
function NextTicket({ c, onOpen }: { c: Course; onOpen: () => void }) {
  const d = startParts(c.starts_at);
  return (
    <button type="button" className="op-tr-next" style={tint(lookOf(c.field).color)} onClick={onOpen}>
      <span className="op-tr-date">
        <small>{d.month}月</small>
        <b>{d.day}</b>
        <small>{d.weekday}</small>
      </span>
      <span className="op-tr-next-tx">
        <em>
          <Check size={12} strokeWidth={3} />
          我报的课 · {d.time} 开课
        </em>
        <b>{c.title}</b>
        <small>{c.place}</small>
      </span>
      <ChevronRight size={18} strokeWidth={2} />
    </button>
  );
}

/** 课程卡：左边浅色方块里的分类 emoji；右边课名、老师、开课时间和课时；底下名额进度条和学费 */
function CourseCard({ c, i, onOpen }: { c: Course; i: number; onOpen: () => void }) {
  const { color, emoji } = lookOf(c.field);
  const off = !c.mine && (c.closed || c.left === 0);
  const pct = c.seats ? Math.round((c.enrolled / c.seats) * 100) : 0;
  return (
    <button
      type="button"
      className={`op-tc${off ? ' off' : ''}`}
      style={{ ...tint(color), '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-tc-main">
        <Emo e={emoji} className="op-tc-ic" />
        <div>
          <h3>{c.title}</h3>
          <p>
            {c.teacher} · {c.teacher_intro}
          </p>
          <p className="op-tc-when">
            {startText(c.starts_at)} · {c.lesson_count} 节 · {c.mode_name}
          </p>
        </div>
      </div>
      <div className="op-tc-foot">
        {c.mine ? (
          <span className="op-tc-mine">
            <Check size={12} strokeWidth={3} />
            已报名
          </span>
        ) : (
          <span className="op-tc-seat">
            <i style={{ '--p': `${pct}%` } as CSSProperties} />
            <span className={!off && c.left <= 5 ? 'hot' : ''}>{seatText(c)}</span>
          </span>
        )}
        <b className={c.free ? 'free' : ''}>{priceText(c)}</b>
      </div>
    </button>
  );
}

/** 课程卡的骨架：同一个外框（.op-tc）——emoji 方块、课名两行、老师和时间各一行；底下进度条和学费 */
function CourseCardsSkeleton() {
  return (
    <Skeleton className="op-skel op-sk-stack">
      {[0, 1, 2].map((i) => (
        <div key={i} className="op-tc">
          <div className="op-tc-main">
            <Sk w={56} h={56} r={18} />
            <span className="op-sk-col" style={{ gap: 8 }}>
              <SkText widths={[i === 1 ? '70%' : '88%']} size={16} />
              <Sk w={150} h={12} />
              <Sk w={190} h={12} />
            </span>
          </div>
          <div className="op-tc-foot">
            <Sk w={110} h={14} />
            <Sk w={48} h={20} r={6} style={{ marginLeft: 'auto' }} />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}
