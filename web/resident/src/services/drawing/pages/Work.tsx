import { BookHeart, CircleAlert, Download, Images, Printer, RotateCcw, Share2, WifiOff } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState, Sk, Skeleton, SkText, useToast } from '../../../components';
import { inWechat } from '../../../shell/wechat';
import '../../bills/bills.css';
import { BillsHeader } from '../../bills/BillsUi';
import { getWork, type Work } from '../api';
import { ShareSheet } from '../share';

const POLL_MS = 2000;

/** 一件作品（B2-44）：排队中、生成中每 2 秒查一次进度；画好了显示作品，没画出来说明不扣次数、可以再试。 */
export default function WorkPage() {
  const id = Number(useParams().id);
  const [work, setWork] = useState<Work>();
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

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
    <div className="r-page bl-page">
      <BillsHeader title={title} />
      <div className="r-scroll">
        {!work ? (
          error ? (
            <ErrorState message={error} onRetry={() => setTick((t) => t + 1)} />
          ) : (
            <WorkSkeleton />
          )
        ) : work.status === 'done' ? (
          <Done work={work} onChange={setWork} />
        ) : work.status === 'failed' || work.status === 'blocked' ? (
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

/** 再画一次：回到对应的制作页，带上这次的风格、模板或动法 */
const againOf = (work: Work) => `/s/drawing/${work.kind}?style=${work.style}`;

function Done({ work, onChange }: { work: Work; onChange: (w: Work) => void }) {
  const toast = useToast();
  const [sharing, setSharing] = useState(false);
  const [saving, setSaving] = useState(false);
  const video = work.media === 'video';

  /** 存到手机：优先调用 iOS/移动端原生文件分享面板（可直接点「存储图像」），不支持则下载文件 */
  const save = async () => {
    const src = work.images[0];
    if (!src) return;
    if (inWechat) {
      toast(video ? '微信里请点「分享」发给自己后再保存视频' : '长按上面的图片，选「保存到手机」');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(src);
      if (!res.ok) throw new Error();
      const blob = await res.blob();
      const ext = video ? 'mp4' : blob.type.includes('png') ? 'png' : blob.type.includes('jpeg') ? 'jpg' : 'webp';
      const filename = `${work.kind_name}-${work.id}.${ext}`;
      const file = new File([blob], filename, { type: blob.type || (video ? 'video/mp4' : 'image/webp') });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: `${work.kind_name} · ${work.style_name}` });
          return;
        } catch (e) {
          if ((e as DOMException)?.name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast('已开始保存，如未自动下载可长按图片保存');
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      window.open(src, '_blank', 'noopener,noreferrer');
      toast('已打开原图，长按即可保存到相册');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="dr-done">
      {video ? (
        <figure className="dr-result video">
          <video
            src={work.images[0]}
            poster={work.thumbs[0]}
            autoPlay
            loop
            muted
            playsInline
            controls
            aria-label={`${work.kind_name} · ${work.style_name}`}
          />
        </figure>
      ) : (
        <Result image={work.images[0]} thumb={work.thumbs[0]} alt={`${work.kind_name} · ${work.style_name}`} />
      )}
      <p className="dr-caption">
        {work.kind_name} · {work.style_name}
        <span className="dr-ai-tag">AI 生成</span>
      </p>
      <div className="dr-acts">
        <button type="button" className="dr-act" onClick={save} disabled={saving}>
          <span>{saving ? <span className="r-spinner" /> : <Download size={20} />}</span>
          保存
        </button>
        <button
          type="button"
          className={`dr-act${work.share_token ? ' is-shared' : ''}`}
          onClick={() => setSharing(true)}
        >
          <span>
            <Share2 size={20} />
          </span>
          {work.share_token ? '已分享' : '分享'}
        </button>
        {work.print_sizes.length > 0 && (
          <Link className="dr-act" to={`/s/drawing/print/${work.id}`}>
            <span>
              <Printer size={20} />
            </span>
            冲印
          </Link>
        )}
        <Link className="dr-act" to={againOf(work)}>
          <span>
            <RotateCcw size={20} />
          </span>
          再做一次
        </Link>
        <Link className="dr-act" to={`/s/album/?from=drawing&work=${work.id}`}>
          <span>
            <Images size={20} />
          </span>
          去相册
        </Link>
        <Link className="dr-act" to={`/s/memoir/?from=drawing&work=${work.id}`}>
          <span>
            <BookHeart size={20} />
          </span>
          回忆录
        </Link>
      </div>
      {sharing && (
        <ShareSheet
          work={work}
          onChange={(token) => onChange({ ...work, share_token: token })}
          onClose={() => setSharing(false)}
        />
      )}
    </div>
  );
}

/** 作品大图：先铺缩略图（小、到得快，也撑住高度），原图下载完再淡入盖上去。标识画在图上，页面不再另盖。 */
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
    </figure>
  );
}

function Failed({ work }: { work: Work }) {
  return (
    <div className="r-state err dr-failed">
      <CircleAlert size={32} strokeWidth={1.6} />
      <p>{work.error}</p>
      <small>
        {work.kind_name} · {work.style_name}
      </small>
      <Link to={againOf(work)} className="r-btn">
        再试一次
      </Link>
      <Link to="/s/drawing/" className="r-btn ghost">
        回到绘画首页
      </Link>
    </div>
  );
}

/** 作品还没回来：按画好的样子画——竖版大图（头像 2:3）、作品名一行、四个圆形操作（保存、分享、冲印、再做一次）、底下两行说明 */
function WorkSkeleton() {
  return (
    <Skeleton>
      <Sk r={16} className="dr-result dr-sk-result" />
      <Sk w={150} h={17} style={{ margin: '16px auto 0' }} />
      <div className="dr-acts">
        {[28, 28, 28, 52].map((w, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的四个操作
          <span key={i} className="dr-act">
            <Sk w={46} h={46} r="50%" className="dr-sk-blue" />
            <Sk w={w} h={13} />
          </span>
        ))}
      </div>
      <SkText widths={['84%', '40%']} size={13} gap={8} style={{ alignItems: 'center', marginTop: 10 }} />
    </Skeleton>
  );
}
