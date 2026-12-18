import { CheckCircle2, ChevronRight, Lightbulb, Pin } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Empty, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { sendToLearningPlan } from '../../../lib/link-bus';
import EssayCorrections from '../../essay/Corrections';
import { getChildren, wrongBook } from '../api';

/** 家长选择自己的孩子后，查看该孩子的错题与学习记录。 */
export function ParentWrong() {
  const [data, reload, error] = useLoad(getChildren);
  return (
    <div className="r-page">
      <NavBar title="错题回顾" />
      <div className="r-scroll st-pad">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <WrongSkeleton />
        ) : data.children.length === 0 ? (
          <>
            <Empty>还没有儿童档案。建档后就能查看孩子的错题记录。</Empty>
            <Link to="/s/study/new" className="r-btn ghost block">
              给孩子建档案
            </Link>
          </>
        ) : (
          <div className="st-list">
            {data.children.map((child) => (
              <Link key={child.id} to={`/s/study/wrong/${child.id}`} className="r-card st-row">
                <span className="st-row-text">
                  <strong>{child.nickname}</strong>
                  <small>查看错题与学习记录</small>
                </span>
                <ChevronRight size={18} />
              </Link>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function ParentWrongChild() {
  const id = Number(useParams().id);
  return (
    <div className="r-page">
      <NavBar title="错题回顾" />
      <div className="r-scroll st-pad">
        <EssayCorrections key={id} childId={id} />
        <h3 className="r-sec-title">讲题记录</h3>
        <Link to={`/s/study/child/${id}`} className="r-btn ghost block">
          查看孩子的讲题和错题
        </Link>
      </div>
    </div>
  );
}

/** 错题本（B4-42）：问过的题按知识点归类，没讲完的在前；点进去接着讲，或者去讲讲这个知识点。 */
function toSubject(s?: string): 'chinese' | 'math' | 'english' {
  if (s && /语文|阅读|作文|古诗/.test(s)) return 'chinese';
  if (s && /英语|口语|单词/.test(s)) return 'english';
  return 'math';
}

export default function Wrong() {
  const navigate = useNavigate();
  const [book, reload, error] = useLoad(wrongBook);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="r-page">
      <NavBar title="错题回顾" />
      <div className="r-scroll st-pad">
        <EssayCorrections />
        <h3 className="r-sec-title">讲题错题</h3>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !book ? (
          <WrongSkeleton />
        ) : book.length === 0 ? (
          <Empty>还没有讲题记录。拍一道不会的题，讲完就会收进来。</Empty>
        ) : (
          book.map((g, i) => {
            const shown = open === g.knowledge || (open === null && i === 0);
            const done = g.solved === g.count;
            return (
              <section key={g.knowledge} className="r-card st-group st-rise" style={{ animationDelay: `${i * 50}ms` }}>
                <button type="button" className="st-group-head" onClick={() => setOpen(shown ? '' : g.knowledge)}>
                  <span className={`st-ring ${done ? 'done' : ''}`} style={{ ['--p' as string]: g.solved / g.count }}>
                    {done ? <CheckCircle2 size={18} /> : `${g.solved}/${g.count}`}
                  </span>
                  <span className="st-row-text">
                    <strong>{g.knowledge}</strong>
                    <small>
                      {g.subject || '其他'} · {g.count} 道
                      {done ? '，都讲会了' : `，还有 ${g.count - g.solved} 道没讲会`}
                    </small>
                  </span>
                  <ChevronRight size={18} className={`st-chev ${shown ? 'down' : ''}`} />
                </button>
                {shown && (
                  <div className="st-group-body">
                    {g.questions.map((q) => (
                      <Link key={q.id} to={`/s/study/q/${q.id}`} className="st-wrong-q">
                        <span>{q.question}</span>
                        {q.hint && <small>要点：{q.hint}</small>}
                        <em className={q.solved ? 'ok' : ''}>{q.solved ? '讲会了' : '接着讲'}</em>
                      </Link>
                    ))}
                    {g.knowledge !== '还没归类' && (
                      <>
                        <Link
                          to={`/s/study/explain?topic=${encodeURIComponent(g.knowledge)}`}
                          className="r-btn ghost block"
                        >
                          <Lightbulb size={17} />
                          讲讲「{g.knowledge}」
                        </Link>
                        <button
                          type="button"
                          className="r-btn ghost block"
                          onClick={() =>
                            sendToLearningPlan(navigate, {
                              title: `复习：${g.knowledge}`.slice(0, 24),
                              focus: `巩固 ${Math.max(1, g.count - g.solved)} 道错题`,
                              subject: toSubject(g.subject),
                              day: 'today',
                              minutes: 20,
                              source: { kind: 'link', label: '错题本', to: '/s/study/wrong' },
                            })
                          }
                        >
                          <Pin size={16} />
                          贴到学习规划便签
                        </button>
                      </>
                    )}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

/** 错题本的骨架：第一组展开（进度环、知识点、两道题、讲讲按钮），下面几组收起（进度环 + 两行字 + 箭头） */
function WrongSkeleton() {
  const head = (w: string) => (
    <div className="st-group-head">
      <Sk w={44} h={44} className="st-sk-warm" />
      <span className="st-row-text st-sk-gap">
        <Sk w={w} h={17} />
        <Sk w="62%" h={13} />
      </span>
      <Sk w={18} h={18} r={4} />
    </div>
  );
  return (
    <Skeleton>
      <section className="r-card st-group">
        {head('42%')}
        <div className="st-group-body">
          {[0, 1].map((k) => (
            <div key={k} className="st-wrong-q">
              <SkText widths={['94%', '58%', '86%']} size={14} gap={9} />
              <Sk w={44} h={14} className="st-sk-blue" style={{ gridColumn: 2, gridRow: 1, alignSelf: 'center' }} />
            </div>
          ))}
          <Sk w="100%" h={50} r={12} />
        </div>
      </section>
      {['30%', '22%', '28%', '40%'].map((w) => (
        <section key={w} className="r-card st-group">
          {head(w)}
        </section>
      ))}
    </Skeleton>
  );
}
