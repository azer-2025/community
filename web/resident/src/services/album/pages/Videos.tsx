import { Plus } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, Pill, Sk, Skeleton, useLoad } from '../../../components';
import { getVideos, type Video } from '../api';
import { usePoll } from '../sheet';
import { AlbumHeader } from './PotluckUi';

const TONE = { queued: 'orange', running: 'blue', done: 'green', failed: 'red' } as const;

function Card({ v, i }: { v: Video; i: number }) {
  return (
    <Link to={`/s/album/videos/${v.id}`} className="album-vc" style={{ '--i': i } as React.CSSProperties}>
      <span className="album-vc-cover">
        {v.cover ? <img src={v.cover} alt="" loading="lazy" /> : <Emoji e="🎞️" size={32} />}
      </span>
      <span className="album-vc-tx">
        <b>{v.title}</b>
        <small>
          {v.year} 年 · {v.photo_count} 张 · {v.music_name}
        </small>
        <small>{v.by} 做的</small>
      </span>
      {v.status !== 'done' && <Pill tone={TONE[v.status]}>{v.status_name}</Pill>}
    </Link>
  );
}

/** 回忆视频列表：3 张卡，左边 112 宽 16:9 封面，右边标题、「年 · 张数 · 配乐」、「谁做的」 */
function VideosSkeleton() {
  return (
    <Skeleton>
      <div className="album-vlist">
        {[0, 1, 2].map((i) => (
          <span key={i} className="album-vc album-sk-vc">
            <Sk w={112} h={63} r={12} />
            <span className="album-vc-tx">
              <Sk w="72%" h={17} r={6} style={{ margin: '2px 0 4px' }} />
              <Sk w="90%" h={13} r={5} style={{ margin: '2px 0' }} />
              <Sk w="40%" h={13} r={5} style={{ margin: '2px 0' }} />
            </span>
          </span>
        ))}
      </div>
    </Skeleton>
  );
}

/** 回忆视频（A5-31）：全家做过的，新的在前；有在做的每 4 秒刷新一次。 */
export default function Videos() {
  const [data, reload, error] = useLoad(getVideos, []);
  usePoll(reload, !!data?.items.some((v) => v.status === 'queued' || v.status === 'running'), 4000);
  const add = (
    <Link to="/s/album/videos/new" className="album-add" aria-label="做一段回忆视频">
      <Plus size={26} strokeWidth={2} />
    </Link>
  );
  return (
    <div className="r-page pa-page">
      <AlbumHeader title="回忆视频" right={add} />
      <div className="r-scroll">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!error && !data && <VideosSkeleton />}
        {data && data.items.length === 0 && (
          <div className="album-empty">
            <Emoji e="🎬" size={42} />
            <p>把一年的照片做成 1 分钟视频</p>
            <small>挑好照片、配上音乐和字幕，做好了发消息告诉您，还能分享给家人</small>
            <Link to="/s/album/videos/new" className="r-btn">
              做一段
            </Link>
          </div>
        )}
        {data && data.items.length > 0 && (
          <div className="album-vlist">
            {data.items.map((v, i) => (
              <Card key={v.id} v={v} i={i} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
