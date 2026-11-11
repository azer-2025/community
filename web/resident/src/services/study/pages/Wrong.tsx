import { CheckCircle2, ChevronRight, Lightbulb } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Empty, ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { wrongBook } from '../api';

/** 错题本（B4-42）：问过的题按知识点归类，没讲完的在前；点进去接着讲，或者去讲讲这个知识点。 */
export default function Wrong() {
  const [book, reload, error] = useLoad(wrongBook);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="r-page">
      <NavBar title="错题本" />
      <div className="r-scroll st-pad">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !book ? (
          <Loading />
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
                      <Link key={q.id} to={`/s/study/q/${q.id}`} className="st-wrong-q">
                        <span>{q.question}</span>
                        {q.hint && <small>要点：{q.hint}</small>}
                        <em className={q.solved ? 'ok' : ''}>{q.solved ? '讲会了' : '接着讲'}</em>
                      </Link>
                    ))}
                    {g.knowledge !== '还没归类' && (
                      <Link
                        to={`/s/study/explain?topic=${encodeURIComponent(g.knowledge)}`}
                        className="r-btn ghost block"
                      >
                        <Lightbulb size={17} />
                        讲讲「{g.knowledge}」
                      </Link>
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
