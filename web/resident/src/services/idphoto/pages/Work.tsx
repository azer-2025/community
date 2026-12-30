import { Download, Images, Landmark, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, useToast } from '../../../components';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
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
  const [actual, setActual] = useState<{ src: string; width: number; height: number }>();
  const [imageError, setImageError] = useState<string>();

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
    <div className="r-page bl-page ip-page">
      <BillsHeader
        title={w?.title ?? '照片'}
        right={
          w &&
          !busy(w) && (
            <button type="button" className="bl-icon-btn" aria-label="删掉" onClick={remove} disabled={removing}>
              <Trash2 size={18} />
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
            <p>
              {w.kind === 'pro'
                ? '正在处理服装和背景。可以先离开，之后在「我的照片」里查看。'
                : '正在换底色、裁成规格。可以先离开，之后在「我的照片」里查看。'}
            </p>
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
            <div className={`ip-result ${w.kind}`}>
              {w.result && (
                <img
                  src={w.result}
                  alt={w.title}
                  onLoad={({ currentTarget: img }) => {
                    setActual({ src: img.src, width: img.naturalWidth, height: img.naturalHeight });
                    setImageError(undefined);
                  }}
                  onError={({ currentTarget: img }) => setImageError(img.src)}
                />
              )}
            </div>
            <p className="ip-note">
              {w.size_text || '900×1200 像素'}
              {actual && w.result && actual.src === new URL(w.result, location.href).href && w.result_bytes != null
                ? ` · ${Math.ceil(w.result_bytes / 1024)} KB`
                : ''}
            </p>
            {imageError && w.result && imageError === new URL(w.result, location.href).href && (
              <p className="ip-note" role="status">
                成片预览读取失败，可刷新后重试。
              </p>
            )}
            <div className="ip-actions">
              {w.result && (
                <a className="ip-action-primary" href={w.result} target="_blank" rel="noreferrer">
                  <Download size={17} />
                  保存原图
                </a>
              )}
              <div className="ip-action-sub">
                <Link className="ip-action-glass" to="/s/policy/hall">
                  <Landmark size={16} />
                  政务大厅
                </Link>
                <Link className="ip-action-glass" to="/s/album/">
                  <Images size={16} />
                  AI 相册
                </Link>
              </div>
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
