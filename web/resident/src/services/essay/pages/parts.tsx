import { ChevronRight, Plus, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button, Emoji, Pill, useToast } from '../../../components';
import { type Review, saveCorrection } from '../api';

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
export function ReviewBody({ r, collect = false }: { r: Review; collect?: boolean }) {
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
              <Emoji e="👍" size={16} />
              {p.good}
            </p>
          )}
          {p.problem && (
            <p className="es-note problem">
              <Emoji e="⚠️" size={16} />
              {p.problem}
            </p>
          )}
          {p.suggest && (
            <p className="es-note suggest">
              <Emoji e="💡" size={16} />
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
          {(r.typos ?? []).map((typo, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 作文批改条目的保存标识是原结果中的序号
            <CorrectionRow key={`${r.id}:${index}`} review={r} typo={typo} index={index} collect={collect} />
          ))}
          {collect && (
            <Link className="r-btn ghost block" to="/s/study/wrong">
              去错题回顾
              <ChevronRight size={17} />
            </Link>
          )}
        </div>
      )}

      {r.model_essay && (
        <>
          <h3 className="r-sec-title">
            <Emoji e="📖" size={19} /> 同题{r.model_label}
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
              <Emoji e="✏️" size={14} />
              范文只给你对照学习：看看别人怎么写细节，再回去改自己的作文，不要照抄。
            </small>
          </div>
        </>
      )}
    </>
  );
}

function CorrectionRow({
  review,
  typo,
  index,
  collect,
}: {
  review: Review;
  typo: NonNullable<Review['typos']>[number];
  index: number;
  collect: boolean;
}) {
  const toast = useToast();
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const isSaved = saved || review.saved_corrections?.includes(index);
  const save = async () => {
    setSaving(true);
    try {
      await saveCorrection(review.id, index);
      setSaved(true);
    } catch (error) {
      toast((error as Error).message, 'err');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="es-typo">
      <Pill tone={typo.kind === '病句' ? 'orange' : 'red'}>{typo.kind}</Pill>
      <div className="es-typo-body">
        <s>{typo.wrong}</s> → <b>{typo.right}</b>
        {typo.why && <small>{typo.why}</small>}
        {collect && typo.right.trim() && (
          <div className="es-typo-action">
            {isSaved ? (
              <Pill tone="green">已存入错题</Pill>
            ) : (
              <Button kind="ghost" onClick={save} loading={saving}>
                <Plus size={16} />
                存入错题
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
