import { Pin, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { isLocked } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { sendToLearningPlan } from '../../../lib/link-bus';
import { getReview, type Review, retryReview } from '../api';
import { ReviewBody } from './parts';

const POLL_MS = 3000;

/** 批改结果：批改中每 3 秒查一次；批完显示点评和范文；失败可以重新批改。 */
export default function Result() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const toast = useToast();
  const { refresh } = useKidsClock();
  const [loaded, reload, error] = useLoad(() => getReview(id), [id]);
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
        {r.status === 'done' && (
          <>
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
            <ReviewBody r={r} collect />
          </>
        )}
      </div>
    </div>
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
