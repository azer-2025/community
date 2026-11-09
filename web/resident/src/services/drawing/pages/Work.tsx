import { CircleAlert, Images, RotateCcw, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { type CardTemplate, getMeta, getWork, type Work } from '../api';
import { AiMark } from '../parts';
import { CardView } from './Card';

const POLL_MS = 2000;

/** 一件作品（B2-44）：排队中、生成中每 2 秒查一次进度；画好了显示作品，没画出来说明不扣次数、可以再试。 */
export default function WorkPage() {
  const id = Number(useParams().id);
  const [work, setWork] = useState<Work>();
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [meta] = useLoad(getMeta);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick 变了（点重试）重新开始查
  useEffect(() => {
    let alive = true;
    let timer = 0;
    const poll = async () => {
      try {
        const w = await getWork(id);
        if (!alive) return;
        setWork(w);
        setError('');
        if (w.status === 'queued' || w.status === 'running') timer = window.setTimeout(poll, POLL_MS);
      } catch (e) {
        if (!alive) return;
        setError((e as Error).message);
        timer = window.setTimeout(poll, POLL_MS * 2); // 网络断了也接着查，界面上说明
      }
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [id, tick]);

  const title = work ? work.kind_name : '作品';
  return (
    <div className="r-page">
      <NavBar title={title} />
      <div className="r-scroll">
        {!work ? (
          error ? (
            <ErrorState message={error} onRetry={() => setTick((t) => t + 1)} />
          ) : (
            <Loading />
          )
        ) : work.status === 'done' ? (
          <Done work={work} template={meta?.templates.find((t) => t.key === work.style)} />
        ) : work.status === 'failed' ? (
          <Failed work={work} />
        ) : (
          <Waiting work={work} offline={error} />
        )}
      </div>
    </div>
  );
}

function Waiting({ work, offline }: { work: Work; offline: string }) {
  const started = useRef(Date.now());
  const total = useRef(work.wait_seconds ?? 30);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);
  const elapsed = (now - started.current) / 1000;
  const progress = Math.min(0.95, elapsed / total.current);
  const left = Math.max(5, Math.round((total.current - elapsed) / 5) * 5);
  const ahead = work.ahead ?? 0;
  return (
    <div className="dr-wait">
      <span className="dr-wait-photo">
        {work.photo && <img src={work.photo} alt="原照片" />}
        <span className="r-spinner" />
      </span>
      <h2>{work.status === 'running' ? '正在画' : '排队中'}</h2>
      <div className="dr-prog" role="progressbar" aria-valuenow={Math.round(progress * 100)}>
        <i style={{ width: `${progress * 100}%` }} />
      </div>
      <p>
        {ahead > 0 ? `前面还有 ${ahead} 位，` : ''}
        {progress >= 0.95 ? '快好了，再等一下' : `大约还要 ${left} 秒`}
      </p>
      <small>可以先离开这个页面，画好了在「我的作品」里看。</small>
      {offline && (
        <p className="dr-offline" role="status">
          <WifiOff size={16} />
          {offline}，正在重新连接
        </p>
      )}
    </div>
  );
}

function Done({ work, template }: { work: Work; template?: CardTemplate }) {
  const image = work.images[0];
  const again = `${work.kind === 'card' ? 'card' : 'avatar'}?style=${work.style}`;
  return (
    <>
      {work.kind === 'card' && template ? (
        <CardView template={template} image={image} text={work.text} />
      ) : (
        <Result image={image} thumb={work.thumbs[0]} alt={`${work.kind_name} · ${work.style_name}`} />
      )}
      <p className="dr-caption">
        {work.kind_name} · {work.style_name}
      </p>
      <p className="dr-tip center">
        {work.kind === 'card'
          ? '长按插画可以保存到手机。整张贺卡存成一张图片的功能还在做。'
          : '长按图片可以保存到手机。'}
      </p>
      <div className="dr-actions">
        <Link to={`/s/drawing/${again}`} className="r-btn ghost">
          <RotateCcw size={18} />
          再画一次
        </Link>
        <Link to="/s/drawing/works" className="r-btn ghost">
          <Images size={18} />
          我的作品
        </Link>
      </div>
    </>
  );
}

/** 作品大图：先铺缩略图（小、到得快，也撑住高度），原图下载完再淡入盖上去。 */
function Result({ image, thumb, alt }: { image?: string; thumb?: string; alt: string }) {
  const [loaded, setLoaded] = useState(false);
  return (
    <figure className="dr-result">
      {thumb && <img src={thumb} alt="" aria-hidden />}
      <img
        src={image}
        alt={alt}
        className={thumb ? `dr-result-full${loaded ? ' on' : ''}` : undefined}
        onLoad={() => setLoaded(true)}
      />
      <AiMark />
    </figure>
  );
}

function Failed({ work }: { work: Work }) {
  const again = `${work.kind === 'card' ? 'card' : 'avatar'}?style=${work.style}`;
  return (
    <div className="r-state err dr-failed">
      <CircleAlert size={32} strokeWidth={1.6} />
      <p>{work.error}</p>
      <small>
        {work.kind_name} · {work.style_name}
      </small>
      <Link to={`/s/drawing/${again}`} className="r-btn">
        再试一次
      </Link>
      <Link to="/s/drawing/" className="r-btn ghost">
        回到绘画首页
      </Link>
    </div>
  );
}
