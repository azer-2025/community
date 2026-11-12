import { RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Button, ErrorState, Loading, NavBar, useLoad, useToast } from '../../../components';
import { isLocked } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { getReview, type Review, retryReview } from '../api';
import { ReviewBody } from './parts';

const POLL_MS = 3000;

/** 批改结果：批改中每 3 秒查一次；批完显示点评和范文；失败可以重新批改。 */
export default function Result() {
  const id = Number(useParams().id);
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
  if (!r) return <Loading />;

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
        {r.status === 'done' && <ReviewBody r={r} />}
      </div>
    </div>
  );
}
