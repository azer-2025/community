import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Sk } from '../../components';
import { formatTime, getPage, type Photo } from './api';

/** 只看某个场景、某个人的照片；不传是全部 */
export interface Filter {
  tag?: string;
  person?: number;
}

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
 * 时间线：往下滑到底自动加载更早的；version 变了（一批照片传完、人物合并了）就从第一页重新拉。
 * 重新拉第一页时，还在路上的旧请求作废（gen 对不上就丢掉结果）。出错后不自动重试，等居民点「重试」。
 */
export function useTimeline(version: number, filter: Filter = {}) {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const gen = useRef(0);
  const busy = useRef(false);
  const { tag, person } = filter;

  const load = useCallback(
    async (from: string | null) => {
      if (from && busy.current) return;
      const mine = from ? gen.current : ++gen.current;
      busy.current = true;
      setError('');
      try {
        const page = await getPage(from, { tag, person });
        if (mine !== gen.current) return;
        setPhotos((prev) => (from ? [...prev, ...page.items] : page.items));
        setCursor(page.next_cursor);
        setDone(!page.next_cursor);
      } catch (e) {
        if (mine === gen.current) setError((e as Error).message);
      } finally {
        if (mine === gen.current) busy.current = false;
      }
    },
    [tag, person],
  );

  // biome-ignore lint/correctness/useExhaustiveDependencies: version 变了就从第一页重拉
  useEffect(() => {
    load(null);
  }, [load, version]);

  const more = useCallback(() => {
    if (!done && !error && cursor) load(cursor);
  }, [done, error, cursor, load]);
  return { photos, done, error, more, retry: () => load(cursor) };
}

/** 底部哨兵进入视野（提前 600px）就加载下一页。用回调 ref：哨兵晚渲染也能在挂上时开始观察 */
export function useSentinel(more: () => void) {
  return useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const io = new IntersectionObserver((entries) => entries[0].isIntersecting && more(), { rootMargin: '600px' });
      io.observe(el);
      return () => io.disconnect();
    },
    [more],
  );
}

/** 按月分组的照片格子。onPick 给了就是「挑照片」模式（人物里点「这张不是 TA」），不跳大图 */
export function MonthGrid({ photos, onPick }: { photos: Photo[]; onPick?: (p: Photo) => void }) {
  return byMonth(photos).map((g) => (
    <section key={g.month}>
      <h3 className="album-month">{monthLabel(g.month)}</h3>
      <div className="album-grid">
        {g.photos.map((p, i) =>
          onPick ? (
            <button key={p.id} type="button" className="album-cell pick" onClick={() => onPick(p)}>
              <img src={p.thumb} alt="" loading="lazy" decoding="async" />
            </button>
          ) : (
            <Link
              key={p.id}
              to={`/s/album/photo/${p.id}`}
              className="album-cell"
              aria-label={`${formatTime(p.taken_at ?? p.uploaded_at, false)}${p.taken_at ? '拍摄' : '上传'}，本月第 ${i + 1} 张照片`}
            >
              <img src={p.thumb} alt="" loading="lazy" decoding="async" />
              {!p.taken_at && <span className="album-badge">无拍摄时间</span>}
            </Link>
          ),
        )}
      </div>
    </section>
  ));
}

/** 骨架里的一个月：月份标题 + n 个方格（和 MonthGrid 同样的 album-month / album-grid，3 列、2px 缝、外圆角 8） */
export function SkMonth({ w = 44, n }: { w?: number; n: number }) {
  return (
    <section>
      <h3 className="album-month album-sk-ln" style={{ height: 29 }}>
        <Sk w={w} h={19} r={6} />
      </h3>
      <div className="album-grid">
        {Array.from({ length: n }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格
          <i key={i} className="sk album-sk-cell" aria-hidden />
        ))}
      </div>
    </section>
  );
}
