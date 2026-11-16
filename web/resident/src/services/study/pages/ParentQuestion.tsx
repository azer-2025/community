import { ImageOff } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { ErrorState, NavBar, Pill, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { parentQuestion } from '../api';

/** 家长看一道题的讲解过程（B4-44）：照片 7 天后删除，之后只剩题目文字。 */
export default function ParentQuestion() {
  const { id, qid } = useParams();
  const [q, reload, error] = useLoad(() => parentQuestion(Number(id), Number(qid)), [id, qid]);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!q) return <ParentQuestionSkeleton />;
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

/** 一道题讲解过程的骨架：题目卡（科目、知识点标签，两行题目，一行要点）、「讲解过程」标题照常、孩子和成长伙伴一来一回的气泡 */
function ParentQuestionSkeleton() {
  return (
    <div className="r-page">
      <NavBar title="讲过的题" />
      <Skeleton className="r-scroll st-pad">
        <div className="r-card st-result st-sk-result">
          <div className="st-tags">
            <Sk w={44} h={22} r={11} className="st-sk-blue" />
            <Sk w={100} h={22} r={11} />
          </div>
          <SkText widths={['96%', '62%']} size={17} gap={10} />
          <Sk w="80%" h={13} />
        </div>
        <h3 className="r-sec-title">讲解过程</h3>
        <div className="st-bubbles">
          <div className="st-bubble child">
            <Sk w="46%" h={48} r="18px 18px 6px 18px" className="st-sk-blue" />
          </div>
          <div className="st-bubble buddy">
            <Sk w={32} h={32} className="st-sk-buddy" />
            <Sk w="68%" h={77} r="18px 18px 18px 6px" className="st-sk-card" />
          </div>
          <div className="st-bubble child">
            <Sk w="22%" h={48} r="18px 18px 6px 18px" className="st-sk-blue" />
          </div>
          <div className="st-bubble buddy">
            <Sk w={32} h={32} className="st-sk-buddy" />
            <Sk w="68%" h={106} r="18px 18px 18px 6px" className="st-sk-card" />
          </div>
        </div>
      </Skeleton>
    </div>
  );
}
