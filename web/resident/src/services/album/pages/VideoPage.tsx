import { Copy, Link2Off, LoaderCircle, Pause, Play, Send, Share2, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { deleteVideo, getVideo, shareVideo, unshareVideo, type Video } from '../api';
import { monthDay, Sheet, usePoll } from '../sheet';
import { MonthGrid, SkMonth } from '../timeline';
import { AlbumHeader } from './PotluckUi';

const inWechat = () => /MicroMessenger/i.test(navigator.userAgent);

/** 分享（A5-33）：生成 7 天有效的链接；微信里跳到分享页指引点右上角转发，别的浏览器用系统分享或复制链接。 */
function ShareBox({ video, onChange }: { video: Video; onChange: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const share = video.share && !video.share.expired ? video.share : null;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      onChange();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const send = async () => {
    const s = share ?? (await shareVideo(video.id));
    const url = `${location.origin}${s.path}`;
    if (inWechat()) {
      location.href = `${url}?guide=1`;
      return;
    }
    if (navigator.share) {
      await navigator.share({ title: video.title, url }).catch(() => undefined);
    } else {
      await navigator.clipboard.writeText(url);
      toast('链接已复制，发给家人就能看');
    }
  };
  const copy = async () => {
    if (!share) return;
    await navigator.clipboard.writeText(`${location.origin}${share.path}`);
    toast('链接已复制');
  };
  return (
    <div className="album-share">
      <div className="album-share-t">
        <Share2 size={18} />
        <b>分享给家人</b>
        <small>
          {share
            ? `链接 ${monthDay(share.expires_at)}前有效，不用登录就能看`
            : video.share?.expired
              ? '上次的链接已经过期了，再分享会换一个新的'
              : '生成一个链接，7 天有效，只看得到这段视频'}
        </small>
      </div>
      <div className="album-row">
        <Button loading={busy} onClick={() => run(send)}>
          <Send size={16} /> 发给家人
        </Button>
        {share && (
          <>
            <Button kind="ghost" onClick={copy} disabled={busy}>
              <Copy size={16} /> 复制
            </Button>
            <Button
              kind="ghost"
              onClick={() => run(() => unshareVideo(video.id))}
              disabled={busy}
              aria-label="取消分享"
            >
              <Link2Off size={16} />
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** 一段视频：16:9 播放器、标题和「年 · 张数 · 配乐 · 谁做的」，下面「用到的照片」和方格 */
function VideoSkeleton() {
  return (
    <Skeleton>
      <Sk w="calc(100% - 32px)" r={20} className="album-sk-player" />
      <div className="album-vinfo">
        <Sk w="56%" h={17} r={6} style={{ margin: '3px 0' }} />
        <Sk w="84%" h={15} r={5} style={{ margin: '3px 0' }} />
      </div>
      <h3 className="album-sec album-sk-ln" style={{ height: 25 }}>
        <Sk w={90} h={17} r={6} />
      </h3>
      <SkMonth w={44} n={6} />
    </Skeleton>
  );
}

/** 苹果「回忆」电影式轮播预览（在高清 MP4 渲染中或无视频文件时提供 Ken-Burns 推拉镜头秒播预览） */
function MemoryPreviewPlayer({ video, waiting }: { video: Video; waiting: boolean }) {
  const slides =
    video.photos && video.photos.length > 0 ? video.photos.map((p) => p.thumb) : video.cover ? [video.cover] : [];
  const [idx, setIdx] = useState(0);
  const [playing, setPlaying] = useState(true);

  useEffect(() => {
    if (!playing || slides.length <= 1) return;
    const timer = window.setInterval(() => {
      setIdx((cur) => (cur + 1) % slides.length);
    }, 3600);
    return () => window.clearInterval(timer);
  }, [playing, slides.length]);

  return (
    <div className="album-player album-mem-player">
      {slides.map((src, i) => (
        <img
          key={`${src}-${i}`}
          src={src}
          alt={video.title}
          className={`album-mem-slide${i === idx ? ' is-active' : ''}${playing ? ' is-playing' : ''}`}
        />
      ))}
      <div className="album-mem-scrim" aria-hidden="true" />
      {slides.length > 1 && (
        <div className="album-mem-bars" aria-hidden="true">
          {slides.map((src, i) => (
            <span key={`${src}-${i}`} className="album-mem-bar">
              <i className={i < idx ? 'is-done' : i === idx ? (playing ? 'is-now' : 'is-paused') : ''} />
            </span>
          ))}
        </div>
      )}
      {waiting && (
        <span className="album-mem-status">
          <LoaderCircle className="album-spin" size={13} />
          高清 MP4 合成中…
        </span>
      )}
      <div className="album-mem-foot">
        <div className="album-mem-meta">
          <strong>{video.title}</strong>
          <small>
            {video.year} 年 · {video.photo_count} 张 · {video.music_name}配乐
          </small>
        </div>
        {slides.length > 1 && (
          <button
            type="button"
            className="album-mem-toggle"
            aria-label={playing ? '暂停预览' : '继续播放'}
            onClick={() => setPlaying((p) => !p)}
          >
            {playing ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
          </button>
        )}
      </div>
    </div>
  );
}

/** 一段回忆视频（A5-31～A5-33）：排队、在做的每 3 秒看一次；做好了播放、分享、删除。 */
export default function VideoPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const [video, reload, error] = useLoad(() => getVideo(id), [id]);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const waiting = video?.status === 'queued' || video?.status === 'running';
  usePoll(reload, waiting, 3000);
  const remove = async () => {
    if (!video) return;
    setBusy(true);
    try {
      await deleteVideo(video.id);
      toast('视频删掉了');
      navigate('/s/album/videos', { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
      setAsking(false);
    }
  };
  return (
    <div className="r-page pa-page">
      <AlbumHeader title={video?.title ?? '回忆视频'} />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!error && !video && <VideoSkeleton />}
        {video && (
          <>
            {video.status === 'done' && video.url ? (
              // biome-ignore lint/a11y/useMediaCaption: 视频里的字幕是画面上的，配乐没有说话
              <video className="album-player" src={video.url} poster={video.cover ?? undefined} controls playsInline />
            ) : (video.photos && video.photos.length > 0) || video.cover ? (
              <MemoryPreviewPlayer video={video} waiting={waiting} />
            ) : (
              <div className="album-player wait">
                <Emoji e="🎞️" size={42} />
                {waiting && <LoaderCircle className="album-spin" size={22} />}
                <b>
                  {video.status === 'queued'
                    ? video.ahead
                      ? `排队中，前面还有 ${video.ahead} 段`
                      : '排上队了，马上开始'
                    : video.status === 'running'
                      ? '正在做，一般 1～2 分钟'
                      : '这段没做成'}
                </b>
                <small>
                  {video.status === 'failed'
                    ? `${video.error || '出了点问题'}，可以重新做一段`
                    : '做好了会在「消息」里告诉您，可以先去看别的'}
                </small>
              </div>
            )}
            <div className="album-vinfo">
              <b>{video.title}</b>
              <small>
                {video.year} 年 · {video.photo_count} 张照片 · {video.music_name} · {video.by} 做的
              </small>
            </div>
            {video.status === 'done' && <ShareBox video={video} onChange={reload} />}
            {video.photos && video.photos.length > 0 && (
              <>
                <h3 className="album-sec">用到的照片</h3>
                <MonthGrid photos={video.photos} />
              </>
            )}
            {video.can_delete && !waiting && (
              <button type="button" className="album-del album-vdel" onClick={() => setAsking(true)}>
                <Trash2 size={16} /> 删掉这段视频
              </button>
            )}
          </>
        )}
      </div>
      {asking && (
        <Sheet title="删掉这段视频？" onClose={() => setAsking(false)} busy={busy}>
          <p className="album-sheet-p">删掉后分享出去的链接也打不开了，照片不受影响。</p>
          <div className="album-row">
            <Button kind="ghost" onClick={() => setAsking(false)} disabled={busy}>
              不删了
            </Button>
            <Button kind="danger" loading={busy} onClick={remove}>
              删掉
            </Button>
          </div>
        </Sheet>
      )}
    </div>
  );
}
