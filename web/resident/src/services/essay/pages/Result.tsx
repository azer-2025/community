import { Pin, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AppleDisclosure,
  Button,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  SkText,
  useLoad,
  useToast,
} from '../../../components';
import { isLocked } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { sendToLearningPlan } from '../../../lib/link-bus';
import { getReview, type Review, retryReview, reviseParagraph } from '../api';
import { ReviewBody } from './parts';

const POLL_MS = 3000;

/** 批改结果：批改中每 3 秒查一次；批完显示点评和范文；失败可以重新批改。 */
export default function Result() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const previousId = Number(params.get('before')) || 0;
  const toast = useToast();
  const { refresh } = useKidsClock();
  const [loaded, reload, error] = useLoad(() => getReview(id), [id]);
  const [original] = useLoad(() => (previousId ? getReview(previousId) : Promise.resolve(null)), [previousId]);
  const [r, setR] = useState<Review | null>(null);
  const [pollError, setPollError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loaded) setR(loaded);
  }, [loaded]);
  const waiting = r?.status === 'queued' || r?.status === 'running';
  useEffect(() => {
    if (!waiting) return;
    const t = window.setInterval(() => {
      getReview(id).then(
        (x) => {
          setR(x);
          setPollError('');
        },
        (e: Error) => setPollError(e.message),
      );
    }, POLL_MS);
    return () => window.clearInterval(t);
  }, [waiting, id]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!r) return <ResultSkeleton />;

  const retry = async () => {
    setBusy(true);
    try {
      setR(await retryReview(r.id));
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="r-page es-page">
      <NavBar title={`《${r.title}》`} />
      <div className="r-scroll">
        {waiting && (
          <div className="r-card es-wait kd-rise">
            <span className="es-pen" />
            <strong>老师正在认真批改…</strong>
            <small>逐段看、找错别字、再写一篇参考范文，大约要半分钟</small>
            {pollError && <small className="es-err">查结果没连上：{pollError}，会自动再试</small>}
          </div>
        )}
        {r.status === 'failed' && (
          <div className="r-card es-wait kd-rise">
            <strong>{r.error || '这次没批完'}</strong>
            <Button onClick={retry} loading={busy}>
              <RotateCcw size={16} />
              重新批改
            </Button>
          </div>
        )}
        {r.status === 'done' && r.id === id && (
          <>
            {original?.score != null && r.score != null && (
              <section className="r-card">
                <h3>两次批改对照</h3>
                <p>
                  原稿 {original.score} 分 · 修订稿 {r.score} 分（AI 评分仅供参考）
                </p>
                {original.overall && <p>原稿点评：{original.overall}</p>}
                {r.overall && <p>修订稿点评：{r.overall}</p>}
              </section>
            )}
            <Revise key={r.id} review={r} />
            <div style={{ padding: '0 16px 8px' }}>
              <Button
                kind="ghost"
                block
                onClick={() =>
                  sendToLearningPlan(navigate, {
                    title: `修改《${r.title}》`.slice(0, 24),
                    focus: (r.overall || '按批改建议修改一段作文').slice(0, 32),
                    subject: 'chinese',
                    day: 'today',
                    minutes: 25,
                    source: { kind: 'link', label: '作文批改', to: `/s/essay/r/${r.id}` },
                  })
                }
              >
                <Pin size={16} />
                贴到学习规划便签
              </Button>
            </div>
            <ReviewBody r={r} />
          </>
        )}
      </div>
    </div>
  );
}

function Revise({ review }: { review: Review }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useKidsClock();
  const paragraphs = (review.text ?? '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const [index, setIndex] = useState(0);
  const [draft, setDraft] = useState(paragraphs[0] ?? '');
  const [busy, setBusy] = useState(false);
  if (!paragraphs.length) return null;

  const submit = async () => {
    if (busy || draft.trim() === paragraphs[index]) return;
    setBusy(true);
    try {
      const next = await reviseParagraph(review.id, index, draft);
      navigate(`/s/essay/r/${next.id}?before=${review.id}`);
    } catch (e) {
      if (isLocked(e)) refresh();
      else toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <AppleDisclosure title="自己修改一段，再批一次">
      <label htmlFor="essay-revise-index">选要改的段落</label>
      <select
        id="essay-revise-index"
        value={index}
        disabled={busy}
        onChange={(e) => {
          const next = Number(e.target.value);
          setIndex(next);
          setDraft(paragraphs[next]);
        }}
      >
        {paragraphs.map((_, i) => (
          <option key={String(i)} value={i}>
            第 {i + 1} 段
          </option>
        ))}
      </select>
      <p>{review.paragraphs?.[index]?.suggest || '想一想这段怎么写得更清楚。'}</p>
      <textarea
        aria-label="修订后的这一段"
        className="kd-input"
        rows={5}
        value={draft}
        disabled={busy}
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button onClick={submit} loading={busy} disabled={!draft.trim() || draft.trim() === paragraphs[index]}>
        保留原稿并提交复批
      </Button>
    </AppleDisclosure>
  );
}

/** 批改结果：分数卡（大分数、几类文、三行总评、AI 标）、「逐段点评」和两段点评卡（段号、原文块、两条点评） */
function ResultSkeleton() {
  return (
    <div className="r-page es-page">
      <NavBar title="作文批改" />
      <Skeleton className="r-scroll">
        <div className="r-card es-score">
          <Sk w={82} h={46} r={10} />
          <Sk w={56} h={22} r={11} />
          <SkText widths={['94%', '90%', '52%']} size={15} gap={11} style={{ width: '100%', marginTop: 4 }} />
          <Sk w={64} h={20} r={10} />
        </div>
        <h3 className="r-sec-title">逐段点评</h3>
        {[4, 3].map((n) => (
          <div key={n} className="r-card es-para">
            <Sk w={44} h={12} />
            <div className="es-para-text">
              <SkText widths={['100%', '96%', '98%', '40%'].slice(4 - n)} size={14} gap={12} />
            </div>
            <Sk w="88%" h={14} />
            <Sk w="70%" h={14} />
          </div>
        ))}
      </Skeleton>
    </div>
  );
}
