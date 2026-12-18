import { Download, Images, Landmark, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, useToast } from '../../../components';
import { BASE, busy, deleteWork, getWork, type Work as WorkT } from '../api';

const POLL_MS = 3000;

/** 一件作品：生成中每 3 秒看一次；好了显示单张、冲印版，点开原图长按保存。 */
export default function Work() {
  const { id = '' } = useParams();
  const toast = useToast();
  const nav = useNavigate();
  const [w, setW] = useState<WorkT>();
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [removing, setRemoving] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick 是「重试」
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const load = () =>
      getWork(id).then(
        (x) => {
          if (!alive) return;
          setW(x);
          setError('');
          if (busy(x)) timer = window.setTimeout(load, POLL_MS);
        },
        (e: Error) => alive && setError(e.message),
      );
    load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, tick]);

  const remove = async () => {
    if (!w || !window.confirm('删掉这张照片？自拍也一起删掉')) return;
    setRemoving(true);
    try {
      await deleteWork(w.id);
      toast('删掉了');
      nav(BASE, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setRemoving(false);
    }
  };

  return (
    <div className="r-page ip-page">
      <NavBar
        title={w?.title ?? '照片'}
        right={
          w &&
          !busy(w) && (
            <button type="button" className="ip-icon" aria-label="删掉" onClick={remove} disabled={removing}>
              <Trash2 size={20} />
            </button>
          )
        }
      />
      <div className="r-scroll ip-scroll">
        {error ? (
          <ErrorState message={error} onRetry={() => setTick((t) => t + 1)} />
        ) : !w ? (
          <WorkSkeleton />
        ) : busy(w) ? (
          <div className="ip-wait">
            {w.source && <img src={w.source} alt="" />}
            <span className="r-spinner" />
            <b>{w.status_text}…</b>
            <p>换底色、裁成规格，大概半分钟到一分钟，可以先去做别的，回来在「我的照片」里看。</p>
          </div>
        ) : w.status === 'failed' ? (
          <div className="ip-wait">
            {w.source && <img className="dim" src={w.source} alt="" />}
            <b>没生成出来</b>
            <p>{w.error}</p>
            <Button onClick={() => nav(`${BASE}/new?kind=${w.kind}${w.spec ? `&spec=${w.spec}` : ''}`)}>
              重新拍一张
            </Button>
          </div>
        ) : (
          <>
            <div className={`ip-result ${w.kind}`}>{w.result && <img src={w.result} alt={w.title} />}</div>
            <p className="ip-note">
              {w.size_text || '900×1200 像素'} · 带「{w.ai_label}」标识
            </p>
            <div className="ip-actions">
              {w.result && (
                <a className="r-btn ghost" href={w.result} target="_blank" rel="noreferrer">
                  <Download size={18} />
                  看原图 / 保存
                </a>
              )}
              <Link className="r-btn ghost" to="/s/policy/hall">
                <Landmark size={18} />
                回政务大厅办事
              </Link>
              <Link className="r-btn ghost" to="/s/album/">
                <Images size={18} />
                去 AI 相册
              </Link>
            </div>
            {w.sheet && (
              <>
                <h2 className="ip-h2">6 寸冲印版 · {w.sheet_count} 张</h2>
                <a className="ip-sheet" href={w.sheet} target="_blank" rel="noreferrer">
                  <img src={w.sheet} alt="6 寸冲印版" />
                </a>
                <p className="ip-note left">保存到手机后，拿到照相馆或自助冲印机按 6 寸冲印，沿浅灰线剪开就行。</p>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 做好的照片：居中竖版大图、尺寸一行、「看原图」按钮、冲印版标题和横版冲印图（生成中、失败的版面加载后再换） */
function WorkSkeleton() {
  return (
    <Skeleton>
      <div className="ip-result">
        <Sk w="54%" r={6} style={{ aspectRatio: '3 / 4' }} />
      </div>
      <div className="ip-note ip-sk-note">
        <Sk w="46%" h={12} />
      </div>
      <div className="ip-actions">
        <Sk w={150} h={44} r={12} />
      </div>
      <h2 className="ip-h2">
        <Sk w={150} h={17} r={6} />
      </h2>
      <div className="ip-sheet">
        <Sk w="100%" r={4} style={{ aspectRatio: '3 / 2' }} />
      </div>
    </Skeleton>
  );
}
