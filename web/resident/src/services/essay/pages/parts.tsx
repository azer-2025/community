import { BookOpenText, ChevronRight, CircleAlert, Lightbulb, PencilLine, Sparkles, ThumbsUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Pill } from '../../../components';
import type { Review } from '../api';

export const fmt = (iso: string) =>
  new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export function ReviewRow({ r, to }: { r: Review; to: string }) {
  return (
    <Link to={to} className="r-card kd-row">
      <span className="kd-row-main">
        <strong>《{r.title}》</strong>
        <small>
          {fmt(r.created_at)} · {r.grade} · {r.size} 字
        </small>
      </span>
      {r.status === 'done' ? (
        <span className="kd-score">
          {r.score}
          <small>分</small>
        </span>
      ) : r.status === 'failed' ? (
        <Pill tone="red">没批完</Pill>
      ) : (
        <Pill tone="blue">批改中</Pill>
      )}
      <ChevronRight size={18} />
    </Link>
  );
}

/** 批改结果：分数和档、总评、逐段点评、错别字病句、参考范文（标「参考范文」「AI 生成」）。孩子和家长共用。 */
export function ReviewBody({ r }: { r: Review }) {
  return (
    <>
      <div className="r-card es-score kd-rise">
        <div className="es-score-num">
          <strong>{r.score}</strong>
          <span>分</span>
        </div>
        <Pill tone={r.band === '一类文' ? 'green' : r.band === '四类文' ? 'orange' : 'blue'}>{r.band}</Pill>
        <p>{r.overall}</p>
        <span className="kd-tag ai">
          <Sparkles size={12} />
          {r.ai_label}
        </span>
      </div>

      <h3 className="r-sec-title">逐段点评</h3>
      {(r.paragraphs ?? []).map((p, i) => (
        <div key={p.text.slice(0, 20) + String(i)} className="r-card es-para kd-rise">
          <span className="es-para-no">第 {i + 1} 段</span>
          <p className="es-para-text">{p.text}</p>
          {p.good && (
            <p className="es-note good">
              <ThumbsUp size={15} />
              {p.good}
            </p>
          )}
          {p.problem && (
            <p className="es-note problem">
              <CircleAlert size={15} />
              {p.problem}
            </p>
          )}
          {p.suggest && (
            <p className="es-note suggest">
              <Lightbulb size={15} />
              {p.suggest}
            </p>
          )}
        </div>
      ))}

      <h3 className="r-sec-title">错别字和病句</h3>
      {(r.typos ?? []).length === 0 ? (
        <p className="kd-empty">没找到错别字和病句，书写很认真！</p>
      ) : (
        <div className="r-card es-typos">
          {(r.typos ?? []).map((t) => (
            <div key={t.wrong + t.right} className="es-typo">
              <Pill tone={t.kind === '病句' ? 'orange' : 'red'}>{t.kind}</Pill>
              <span>
                <s>{t.wrong}</s> → <b>{t.right}</b>
                {t.why && <small>{t.why}</small>}
              </span>
            </div>
          ))}
        </div>
      )}

      {r.model_essay && (
        <>
          <h3 className="r-sec-title">
            <BookOpenText size={18} /> 同题{r.model_label}
          </h3>
          <div className="r-card es-model">
            <div className="es-model-tags">
              <span className="kd-tag">{r.model_label}</span>
              <span className="kd-tag ai">
                <Sparkles size={12} />
                {r.ai_label}
              </span>
            </div>
            {r.model_essay.split(/\n+/).map((line) => (
              <p key={line.slice(0, 24)}>{line}</p>
            ))}
            <small>
              <PencilLine size={13} />
              范文只给你对照学习：看看别人怎么写细节，再回去改自己的作文，不要照抄。
            </small>
          </div>
        </>
      )}
    </>
  );
}
