import { ImagePlus, Plus } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { getPage, getSummary, type Photo } from '../api';
import { useQueue } from '../queue';
import { Picker } from './Picker';
import { SpaceBar } from './SpaceBar';

function monthLabel(month: string) {
  const [y, m] = month.split('-').map(Number);
  return y === new Date().getFullYear() ? `${m}月` : `${y}年${m}月`;
}

/** 按月份分组；接口已按时间倒序，同一个月的照片是连着的。 */
function byMonth(photos: Photo[]) {
  const groups: { month: string; photos: Photo[] }[] = [];
  for (const p of photos) {
    const last = groups[groups.length - 1];
    if (last?.month === p.month) last.photos.push(p);
    else groups.push({ month: p.month, photos: [p] });
  }
  return groups;
}

/**
 * 时间线：往下滑到底自动加载更早的；一批照片传完就从第一页重新拉。
 * 重新拉第一页时，还在路上的旧请求作废（gen 对不上就丢掉结果）。出错后不自动重试，等居民点「重试」。
 */
function useTimeline(version: number) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const gen = useRef(0);
  const busy = useRef(false);

  const load = useCallback(async (from: string | null) => {
    if (from && busy.current) return;
    const mine = from ? gen.current : ++gen.current;
    busy.current = true;
    setError('');
    try {
      const page = await getPage(from);
      if (mine !== gen.current) return;
      setPhotos((prev) => (from ? [...prev, ...page.items] : page.items));
      setCursor(page.next_cursor);
      setDone(!page.next_cursor);
    } catch (e) {
      if (mine === gen.current) setError((e as Error).message);
    } finally {
      if (mine === gen.current) busy.current = false;
    }
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: version 变了（一批照片传完）就从第一页重拉
  useEffect(() => {
    load(null);
  }, [load, version]);

  const more = useCallback(() => {
    if (!done && !error && cursor) load(cursor);
  }, [done, error, cursor, load]);
  return { photos, done, error, more, retry: () => load(cursor) };
}

export default function AlbumHome() {
  const { version } = useQueue();
  const [summary, reloadSummary, summaryError] = useLoad(getSummary, [version]);
  const timeline = useTimeline(version);
  const { more } = timeline;
  // 底部哨兵进入视野（提前 600px）就加载下一页。用回调 ref：哨兵在相册信息回来后才渲染，挂上时再开始观察
  const sentinel = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const io = new IntersectionObserver((entries) => entries[0].isIntersecting && more(), { rootMargin: '600px' });
      io.observe(el);
      return () => io.disconnect();
    },
    [more],
  );

  const add = summary && (
    <Picker limits={summary.upload} className="album-add" label="上传照片">
      <Plus size={26} strokeWidth={2} />
    </Picker>
  );

  if (summaryError)
    return (
      <div className="r-page">
        <NavBar title="家庭相册" />
        <ErrorState message={summaryError} onRetry={reloadSummary} />
      </div>
    );
  if (!summary)
    return (
      <div className="r-page">
        <NavBar title="家庭相册" />
        <Loading />
      </div>
    );

  const { space } = summary;
  const family = summary.members.length > 1;
  const shared = family ? `${summary.members.length} 位家人共享` : '家人绑定这套房后也能看到';
  const first = !timeline.done && !timeline.photos.length && !timeline.error; // 第一页还没回来
  const empty = timeline.done && !timeline.photos.length;
  return (
    <div className="r-page">
      <NavBar title="家庭相册" right={add} />
      <div className="r-scroll">
        <p className="album-who">
          {summary.house} · {shared}
        </p>
        <SpaceBar space={space} />
        {first && <Loading variant="grid" />}
        {empty ? (
          <div className="album-empty">
            <ImagePlus size={40} strokeWidth={1.5} />
            <p>还没有照片</p>
            <small>
              {family
                ? `传上来的照片，${summary.members.join('、')}都能看到`
                : '传上来的照片，家人绑定这套房后都能看到'}
            </small>
            <Picker limits={summary.upload} className="r-btn" label="上传照片">
              上传照片
            </Picker>
          </div>
        ) : (
          byMonth(timeline.photos).map((g) => (
            <section key={g.month}>
              <h3 className="album-month">{monthLabel(g.month)}</h3>
              <div className="album-grid">
                {g.photos.map((p) => (
                  <Link key={p.id} to={`/s/album/photo/${p.id}`} className="album-cell">
                    <img src={p.thumb} alt="" loading="lazy" decoding="async" />
                    {!p.taken_at && <span className="album-badge">无拍摄时间</span>}
                  </Link>
                ))}
              </div>
            </section>
          ))
        )}
        <div ref={sentinel} />
        {timeline.error ? (
          <ErrorState message={timeline.error} onRetry={timeline.retry} />
        ) : (
          !empty &&
          !first && <p className="album-end">{timeline.done ? `共 ${space.photos} 张` : '正在加载更早的照片…'}</p>
        )}
      </div>
    </div>
  );
}
