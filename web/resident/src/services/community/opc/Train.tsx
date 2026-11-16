import { BookOpenCheck, CalendarDays, Check, GraduationCap, MonitorPlay, UsersRound } from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useState } from 'react';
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

/** 开课时间：「11月19日 周三 19:00」 */
export function startText(iso: string) {
  const p = Object.fromEntries(CN.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.month}月${p.day}日 ${p.weekday} ${p.hour}:${p.minute}`;
}

/** 价钱：免费课写「免费」 */
export const priceText = (c: Course) => (c.free ? '免费' : `¥${c.price}`);

/** 课程卡右下角的状态：我报了 / 截止了 / 报满了 / 还剩几位 */
export function seatText(c: Course) {
  if (c.mine) return '已报名';
  if (c.closed) return '已截止';
  if (c.left === 0) return '已报满';
  return c.left <= 5 ? `仅剩 ${c.left} 位` : `还剩 ${c.left} 位`;
}

/**
 * 「技能培训」一栏（D-144）：社区开的接单培训课——怎么开主页、怎么报价，也教上手快的活。
 * 顶上一张卡说清楚学了能干什么、有几门课、多少人报了；下面按开课时间排的课，点进去看大纲、报名。学费开课当天现场交。
 */
export function TrainPane() {
  const [list, setList] = useState<Course[]>();
  const [error, setError] = useState('');
  const nav = useNavigate();
  const load = useCallback(() => {
    setError('');
    listCourses().then(setList, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  const mine = list?.filter((c) => c.mine).length ?? 0;
  return (
    <>
      <section className="op-pro op-train">
        <h2>学门手艺，在家门口接单</h2>
        <p>社区开的接单培训课：怎么开主页、怎么报价，也教上手快的活。学完就能在「接单赚钱」开主页</p>
        <div className="op-pro-stats">
          {[
            [list?.length, '门课在招'],
            [list?.reduce((n, c) => n + c.enrolled, 0), '人已报名'],
            [mine, '门我报了'],
          ].map(([n, label]) => (
            <div key={label as string}>
              {list ? <b key={String(n)}>{n ?? '–'}</b> : <Sk w={30} h={24} r={6} />}
              <span>{label}</span>
            </div>
          ))}
        </div>
      </section>

      <div className="op-sec-h">
        <h2>近期开课</h2>
        {list && <small>学费开课当天现场交</small>}
      </div>
      {error && <ErrorState message={error} onRetry={load} />}
      <div className="op-list">
        {!list && !error && <CourseCardsSkeleton />}
        {list?.length === 0 && <p className="cm-empty">这阵子还没排课，排好了会发通知</p>}
        {list?.map((c, i) => (
          <CourseCard key={c.id} c={c} i={i} onOpen={() => nav(`${OPC}/course/${c.id}`)} />
        ))}
      </div>
      {list && list.length > 0 && <div className="cm-end">课由社区运营排，有想学的手艺可以在「找人帮忙」里说</div>}
    </>
  );
}

/** 课程卡：左边分类色的图标块，右边课名、老师；下面开课时间、几节课、线上线下；底下学费和名额 */
function CourseCard({ c, i, onOpen }: { c: Course; i: number; onOpen: () => void }) {
  const { icon: Icon, color } = lookOf(c.field);
  const Mode = c.mode === 'online' ? MonitorPlay : UsersRound;
  const full = !c.mine && (c.closed || c.left === 0);
  return (
    <button
      type="button"
      className="op-course"
      style={{ ...tint(color), '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-course-top">
        <span className="op-course-ic">
          <Icon size={26} strokeWidth={1.8} />
        </span>
        <div>
          <h3>{c.title}</h3>
          <small>
            {c.teacher} · {c.teacher_intro}
          </small>
        </div>
      </div>
      <div className="op-course-meta">
        <span>
          <CalendarDays size={13} strokeWidth={2} />
          {startText(c.starts_at)}
        </span>
        <span>
          <BookOpenCheck size={13} strokeWidth={2} />
          {c.lesson_count} 节课
        </span>
        <span>
          <Mode size={13} strokeWidth={2} />
          {c.mode_name}
        </span>
      </div>
      <div className="op-course-foot">
        <b className={c.free ? 'free' : ''}>{priceText(c)}</b>
        <span className="op-course-learn">
          <GraduationCap size={13} strokeWidth={2} />
          学完接{c.field === 'other' ? '各类' : `「${c.field_name}」`}的活
        </span>
        <em className={c.mine ? 'mine' : full ? 'off' : ''}>
          {c.mine && <Check size={12} strokeWidth={3} />}
          {seatText(c)}
        </em>
      </div>
    </button>
  );
}

/** 课程卡的骨架：同一个外框（.op-course）——图标块、两行课名和老师，一行三个小信息，底下学费和名额 */
function CourseCardsSkeleton() {
  return (
    <Skeleton className="op-skel op-sk-stack">
      {[0, 1, 2].map((i) => (
        <div key={i} className="op-course">
          <div className="op-course-top">
            <Sk w={56} h={56} r={16} />
            <span className="op-sk-col" style={{ gap: 8 }}>
              <SkText widths={[i === 1 ? '70%' : '88%']} size={16} />
              <Sk w={150} h={12} />
            </span>
          </div>
          <div className="op-course-meta">
            <Sk w={110} h={22} r={7} />
            <Sk w={60} h={22} r={7} />
            <Sk w={70} h={22} r={7} />
          </div>
          <div className="op-course-foot">
            <Sk w={48} h={20} r={6} />
            <Sk w={60} h={20} style={{ marginLeft: 'auto' }} />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}
