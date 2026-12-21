import { CheckCircle2, ChevronRight, Lightbulb, Pin } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Empty, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { sendToLearningPlan } from '../../../lib/link-bus';
import { answerRecheck, type StudyQ, startRecheck, wrongBook } from '../api';

function toSubject(s?: string): 'chinese' | 'math' | 'english' {
  if (s && /语文|阅读|作文|古诗/.test(s)) return 'chinese';
  if (s && /英语|口语|单词/.test(s)) return 'english';
  return 'math';
}

/** 错题本（B4-42）：问过的题按知识点归类，没讲完的在前；点进去接着讲，或者去讲讲这个知识点。 */
export default function Wrong() {
  const navigate = useNavigate();
  const [book, reload, error] = useLoad(wrongBook);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="r-page">
      <NavBar title="错题本" />
      <div className="r-scroll st-pad">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !book ? (
          <WrongSkeleton />
        ) : book.length === 0 ? (
          <Empty>还没有错题。拍一道不会的题，讲完就会收进来。</Empty>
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
                      <ReviewItem key={q.id} question={q} />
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

function ReviewItem({ question: q }: { question: StudyQ }) {
  const toast = useToast();
  const [test, setTest] = useState<StudyQ>();
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState(false);
  const [passed, setPassed] = useState<boolean>();
  const start = async () => {
    setBusy(true);
    try {
      const next = await startRecheck(q.id);
      setTest(next);
      setPassed(next.submitted ? next.solved : undefined);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const submit = async () => {
    if (!test || !answer.trim()) return;
    setBusy(true);
    try {
      setPassed((await answerRecheck(test.id, answer)).passed);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <Link to={`/s/study/q/${q.id}`} className="st-wrong-q">
        <span>{q.question}</span>
        {q.hint && <small>要点：{q.hint}</small>}
        <em className={q.solved ? 'ok' : ''}>{q.solved ? '讲会了' : '接着讲'}</em>
      </Link>
      {q.recheck_state === 'passed' && <small>已有一次独立复测答对</small>}
      {q.recheck_state === 'try_again' && <small>上次复测答案未匹配，建议再回顾</small>}
      {!test && q.recheck_due && (
        <Button kind="ghost" onClick={start} loading={busy}>
          做一道变式复测
        </Button>
      )}
      {test && (
        <div className="r-card">
          <p>{test.question}</p>
          {passed === undefined ? (
            <>
              <label>
                独立作答（有单位就带上单位）
                <input className="kd-input" value={answer} maxLength={80} onChange={(e) => setAnswer(e.target.value)} />
              </label>
              <Button onClick={submit} loading={busy} disabled={!answer.trim()}>
                提交答案
              </Button>
            </>
          ) : (
            <p role="status">{passed ? '本次答案匹配，已记录。' : '答案未匹配，先回顾原题，明天可再测。'}</p>
          )}
        </div>
      )}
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
