import { ImageOff } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, Pill, useLoad } from '../../../components';
import { parentQuestion } from '../api';

/** 家长看一道题的讲解过程（B4-44）：照片 7 天后删除，之后只剩题目文字。 */
export default function ParentQuestion() {
  const { id, qid } = useParams();
  const [q, reload, error] = useLoad(() => parentQuestion(Number(id), Number(qid)), [id, qid]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!q) return <Loading />;
  return (
    <div className="r-page">
      <NavBar title={q.knowledge || '讲过的题'} />
      <div className="r-scroll st-pad">
        {q.photo_url ? (
          <figure className="st-photo">
            <img src={q.photo_url} alt="孩子拍的题" />
          </figure>
        ) : (
          q.source === 'photo' && (
            <p className="st-hint">
              <ImageOff size={14} /> 照片已过 7 天，自动删除了
            </p>
          )
        )}
        <div className="r-card st-result">
          <div className="st-tags">
            {q.subject && <Pill tone="blue">{q.subject}</Pill>}
            {q.knowledge && <Pill>{q.knowledge}</Pill>}
            {q.solved && <Pill tone="green">孩子自己做出来了</Pill>}
          </div>
          {q.figure && <p className="st-figure">图上有：{q.figure}</p>}
          <p className="st-question">{q.question}</p>
          {q.hint && <p className="st-note">讲解要点：{q.hint}</p>}
        </div>
        <h3 className="r-sec-title">讲解过程</h3>
        {q.turns?.length ? (
          <div className="st-bubbles">
            {q.turns.map((t) => (
              <div key={t.id} className={`st-bubble ${t.role}`}>
                {t.role === 'buddy' && <span className="st-buddy-face" aria-hidden="true" />}
                <p>{t.content}</p>
              </div>
            ))}
          </div>
        ) : (
          <p className="st-empty">还没开始讲。</p>
        )}
      </div>
    </div>
  );
}
