import { Check } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { ErrorState, NavBar, Sk, Skeleton, SkText, useToast } from '../../../components';
import { type CourseDetail, cancelCourse, enrollCourse, getCourse } from '../opc-api';
import { lookOf, tint } from './look';
import { Emo, priceText, startParts, startText } from './Train';

/**
 * 课程详情（D-144）：浅色头图正中一个大 emoji 方块；课名、老师；开课、地点、课时、名额四格；
 * 这门课教什么、课程安排（竖线串起来的时间轴）；底栏左边学费、右边报名（报满、截止了按钮灰掉写清楚）。
 * 学费开课当天现场交，学完去「接单赚钱」开主页。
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

  const { color, emoji } = lookOf(c.field);
  const d = startParts(c.starts_at);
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
  const cells: [string, string, string][] = [
    ['🗓️', '开课时间', `${d.month}月${d.day}日 ${d.weekday} ${d.time}`],
    [c.mode === 'online' ? '📺' : '📍', c.mode_name, c.place],
    ['📖', '课时', `${c.lessons.length} 节课`],
    ['👥', '名额', `${c.seats} 人 · 已报 ${c.enrolled}`],
  ];
  const off = c.closed || c.left === 0;
  return (
    <div className="r-page op-page op-detail" style={tint(color)}>
      <NavBar title="技能培训" />
      <div className="r-scroll">
        <header className="op-tc-cover">
          <Emo e={emoji} className="op-tc-hero-ic" />
          <span className="op-tc-mode">{c.mode_name}</span>
        </header>
        <section className="op-card op-tc-id">
          <h1>{c.title}</h1>
          <div className="op-tc-teacher">
            <Emo e="🧑‍🏫" />
            <span>
              <b>{c.teacher}</b>
              <small>{c.teacher_intro}</small>
            </span>
          </div>
          <ul className="op-tc-cells">
            {cells.map(([e, k, v]) => (
              <li key={k}>
                <Emo e={e} />
                <small>{k}</small>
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
          <ol className="op-tc-steps">
            {c.lessons.map((l, i) => (
              <li key={l}>
                <em>{i + 1}</em>
                <span>
                  <small>第 {i + 1} 节</small>
                  {l}
                </span>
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
        ) : (
          <div className="op-tc-buy">
            <span className="op-tc-price">
              <b className={c.free ? 'free' : ''}>{priceText(c)}</b>
              <small>{off ? '下一期再来' : `${c.free ? '' : '现场交 · '}还剩 ${c.left} 位`}</small>
            </span>
            <button
              className="op-primary"
              disabled={busy || off}
              onClick={() => act(enrollCourse, '报好名了，开课前会提醒你')}
            >
              {c.closed ? '已截止报名' : c.left === 0 ? '名额报满了' : busy ? '报名中…' : '立即报名'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/** 课程详情的骨架：同样的头图、课名和老师、四格；介绍三行；课程安排三步；底栏 */
function CourseSkeleton() {
  return (
    <div className="r-page op-page op-detail">
      <NavBar title="技能培训" />
      <Skeleton className="r-scroll op-skel">
        <header className="op-tc-cover sk-cover">
          <Sk w={96} h={96} r={30} style={{ background: 'rgba(255,255,255,0.8)' }} />
        </header>
        <section className="op-card op-tc-id">
          <SkText widths={['86%']} size={22} />
          <div className="op-tc-teacher">
            <Sk w={40} h={40} r={20} />
            <span className="op-sk-col" style={{ gap: 6 }}>
              <Sk w={80} h={14} />
              <Sk w={170} h={12} />
            </span>
          </div>
          <ul className="op-tc-cells">
            {[0, 1, 2, 3].map((i) => (
              <li key={i}>
                <Sk w={22} h={22} r={7} />
                <Sk w={44} h={11} />
                <Sk w={[110, 90, 60, 100][i]} h={14} />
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
          <ol className="op-tc-steps">
            {[0, 1, 2].map((i) => (
              <li key={i}>
                <Sk w={28} h={28} r={14} />
                <span className="op-sk-col" style={{ gap: 6 }}>
                  <Sk w={40} h={11} />
                  <Sk w={[180, 150, 200][i]} h={15} />
                </span>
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
