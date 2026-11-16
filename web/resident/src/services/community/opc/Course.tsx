import { BookOpenCheck, CalendarDays, Check, MapPin, MonitorPlay, UsersRound, Wallet } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, SkText, useToast } from '../../../components';
import { type CourseDetail, cancelCourse, enrollCourse, getCourse } from '../opc-api';
import { lookOf, tint } from './look';
import { priceText, startText } from './Train';

/**
 * 课程详情（D-144）：分类色的头图，课名、老师；开课时间、地点、几节课、名额、学费几行；课程介绍、每节课讲什么；
 * 底栏报名 / 取消报名（报满、截止了按钮灰掉说清楚）。学费开课当天现场交，学完去「接单赚钱」开主页。
 */
export default function Course() {
  const id = Number(useParams().id);
  const [c, setC] = useState<CourseDetail>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const load = useCallback(() => {
    setError('');
    getCourse(id).then(setC, (e: Error) => setError(e.message));
  }, [id]);
  useEffect(load, [load]);

  if (error && !c)
    return (
      <div className="r-page op-page">
        <NavBar title="技能培训" />
        <ErrorState message={error} onRetry={load} />
      </div>
    );
  if (!c) return <CourseSkeleton />;

  const { icon: Icon, color } = lookOf(c.field);
  const Mode = c.mode === 'online' ? MonitorPlay : UsersRound;
  const act = (fn: (id: number) => Promise<CourseDetail>, done: string) => {
    setBusy(true);
    fn(c.id)
      .then(
        (next) => {
          setC(next);
          toast(done);
        },
        (e: Error) => toast(e.message),
      )
      .finally(() => setBusy(false));
  };
  const rows: [typeof CalendarDays, string, string][] = [
    [CalendarDays, '开课', startText(c.starts_at)],
    [c.mode === 'online' ? MonitorPlay : MapPin, c.mode_name, c.place],
    [BookOpenCheck, '课时', `${c.lessons.length} 节课`],
    [UsersRound, '名额', `${c.seats} 人，已报 ${c.enrolled} 人`],
    [Wallet, '学费', c.free ? '免费' : `${c.price} 元，开课当天现场交`],
  ];
  return (
    <div className="r-page op-page op-detail" style={tint(color)}>
      <NavBar title="技能培训" />
      <div className="r-scroll">
        <header className="op-cover">
          <Icon className="op-cover-mark" size={150} strokeWidth={1} aria-hidden />
          <span className="op-field on-cover">
            <Mode size={13} strokeWidth={2.2} />
            {c.mode_name}
          </span>
        </header>
        <section className="op-card op-cs-id">
          <h1>{c.title}</h1>
          <p>
            {c.teacher} · {c.teacher_intro}
          </p>
          <ul className="op-cs-rows">
            {rows.map(([I, k, v]) => (
              <li key={k}>
                <I size={16} strokeWidth={1.9} />
                <span>{k}</span>
                <b>{v}</b>
              </li>
            ))}
          </ul>
        </section>
        <section className="op-card">
          <h2 className="op-h">这门课教什么</h2>
          <p className="op-intro">{c.intro}</p>
        </section>
        <section className="op-card">
          <h2 className="op-h">课程安排</h2>
          <ol className="op-cs-lessons">
            {c.lessons.map((l, i) => (
              <li key={l}>
                <em>{i + 1}</em>
                <span>{l}</span>
              </li>
            ))}
          </ol>
        </section>
        <p className="op-note">
          学完就能在「接单赚钱」开手艺人主页接单。开课前 24 小时以内不能自己取消报名，有事找社区运营。
        </p>
      </div>
      <div className="op-bar">
        {c.mine ? (
          <div className="op-cs-done">
            <span>
              <Check size={18} strokeWidth={2.6} />
              已报名，{startText(c.starts_at)} 见
            </span>
            {c.can_cancel && (
              <button className="op-chip-btn ghost" disabled={busy} onClick={() => act(cancelCourse, '已取消报名')}>
                取消报名
              </button>
            )}
          </div>
        ) : c.closed || c.left === 0 ? (
          <button className="op-primary" disabled>
            {c.closed ? '已截止报名' : '名额报满了，下一期再来'}
          </button>
        ) : (
          <button className="op-primary" disabled={busy} onClick={() => act(enrollCourse, '报好名了')}>
            {busy ? '报名中…' : `报名 · ${priceText(c)}${c.free ? '' : ' 现场交'}`}
          </button>
        )}
      </div>
    </div>
  );
}

/** 课程详情的骨架：头图色带、课名和老师、五行信息；介绍两行；课程安排三行；底栏按钮 */
function CourseSkeleton() {
  return (
    <div className="r-page op-page op-detail">
      <NavBar title="技能培训" />
      <Skeleton className="r-scroll op-skel">
        <header className="op-cover sk-cover">
          <Sk w={80} h={24} style={{ background: 'rgba(255,255,255,0.7)' }} />
        </header>
        <section className="op-card op-cs-id">
          <SkText widths={['86%']} size={22} />
          <Sk w={180} h={13} style={{ marginTop: 10 }} />
          <ul className="op-cs-rows">
            {[0, 1, 2, 3, 4].map((i) => (
              <li key={i}>
                <Sk w={16} h={16} r={5} />
                <Sk w={32} h={14} />
                <Sk w={[130, 150, 60, 120, 140][i]} h={14} style={{ marginLeft: 'auto' }} />
              </li>
            ))}
          </ul>
        </section>
        <section className="op-card">
          <h2 className="op-h">这门课教什么</h2>
          <SkText widths={['96%', '90%', '52%']} size={15} gap={11} style={{ marginTop: 16 }} />
        </section>
        <section className="op-card">
          <h2 className="op-h">课程安排</h2>
          <ol className="op-cs-lessons">
            {[0, 1, 2].map((i) => (
              <li key={i}>
                <Sk w={24} h={24} />
                <Sk w={[180, 150, 200][i]} h={15} />
              </li>
            ))}
          </ol>
        </section>
      </Skeleton>
      <div className="op-bar">
        <Sk w="100%" h={50} />
      </div>
    </div>
  );
}
