import { Heart, ImagePlus, Star, X } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { type Photo, shrinkPhoto } from '../../components';
import { type Card, count, type Person } from './api';

/** 头像底色：同一个人一直同一个颜色 */
const TONES = ['#5b8def', '#f2994a', '#27ae60', '#eb5757', '#9b51e0', '#2d9cdb', '#e2a400', '#ef6c9c'];

export function Avatar({ person, size = 28 }: { person: Pick<Person, 'nickname' | 'tone'>; size?: number }) {
  return (
    <span
      className="cm-av"
      style={{ width: size, height: size, fontSize: size * 0.46, background: TONES[person.tone % TONES.length] }}
      aria-hidden
    >
      {/^邻居\d*$/.test(person.nickname) ? '邻' : person.nickname.slice(0, 1)}
    </span>
  );
}

/** 星级：value 1～5，可带小数（店铺平均分） */
export function Stars({ value, size = 13 }: { value: number; size?: number }) {
  return (
    <span className="cm-stars" role="img" aria-label={`${value} 星`}>
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = Math.max(0, Math.min(1, value - i + 1));
        return (
          <span key={i} className="cm-star" style={{ width: size, height: size }}>
            <Star size={size} strokeWidth={0} className="off" />
            <span style={{ width: `${fill * 100}%` }}>
              <Star size={size} strokeWidth={0} className="on" />
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** 横向一排可选的小标签（话题、分类、排序）。滑动，不显示滚动条。 */
export function Chips<K extends string>({
  items,
  value,
  onChange,
  className = '',
}: {
  items: [K, string][];
  value: K;
  onChange: (k: K) => void;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const on = ref.current?.querySelector<HTMLElement>('.on');
    on?.scrollIntoView({ inline: 'nearest', block: 'nearest', behavior: 'smooth' });
  }, []);
  return (
    <div className={`cm-chips ${className}`} ref={ref}>
      {items.map(([k, label]) => (
        <button key={k} className={k === value ? 'on' : ''} aria-pressed={k === value} onClick={() => onChange(k)}>
          {label}
        </button>
      ))}
    </div>
  );
}

/** 底部弹出的面板：点遮罩或下滑关闭 */
export function Sheet({ title, onClose, children }: { title?: string; onClose: () => void; children: ReactNode }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const t = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(t);
  }, []);
  const close = () => {
    setShown(false);
    window.setTimeout(onClose, 260);
  };
  return (
    <div className={`cm-sheet-wrap${shown ? ' on' : ''}`}>
      <button className="cm-sheet-mask" aria-label="关闭" onClick={close} />
      <div className="cm-sheet" role="dialog" aria-label={title}>
        <i className="cm-sheet-grab" aria-hidden />
        {title && <h3>{title}</h3>}
        {children}
        <button className="cm-sheet-cancel" onClick={close}>
          取消
        </button>
      </div>
    </div>
  );
}

export interface PickedPhoto extends Photo {
  key: number;
}

let photoSeq = 0;

/** 选照片：九宫格，手机上先缩到长边 2048 再传 */
export function PhotoPicker({
  photos,
  max,
  onChange,
  onError,
}: {
  photos: PickedPhoto[];
  max: number;
  onChange: (p: PickedPhoto[]) => void;
  onError: (msg: string) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const pick = async (files: FileList | null) => {
    if (!files) return;
    const room = max - photos.length;
    const list = Array.from(files).slice(0, room);
    if (files.length > room) onError(`最多 ${max} 张，多的没加上`);
    const added: PickedPhoto[] = [];
    for (const f of list) {
      try {
        added.push({ ...(await shrinkPhoto(f)), key: ++photoSeq });
      } catch (e) {
        onError((e as Error).message);
      }
    }
    onChange([...photos, ...added]);
    if (input.current) input.current.value = '';
  };
  return (
    <div className="cm-picks">
      {photos.map((p, i) => (
        <div key={p.key} className="cm-pick" style={{ '--i': i } as React.CSSProperties}>
          <img src={p.url} alt={`第 ${i + 1} 张`} />
          {i === 0 && <em>封面</em>}
          <button
            aria-label="去掉这张"
            onClick={() => {
              URL.revokeObjectURL(p.url);
              onChange(photos.filter((x) => x.key !== p.key));
            }}
          >
            <X size={14} strokeWidth={2.6} />
          </button>
        </div>
      ))}
      {photos.length < max && (
        <button className="cm-pick add" onClick={() => input.current?.click()}>
          <ImagePlus size={26} strokeWidth={1.6} />
          <small>
            {photos.length}/{max}
          </small>
        </button>
      )}
      <input ref={input} type="file" accept="image/*" multiple hidden onChange={(e) => pick(e.target.files)} />
    </div>
  );
}

/** 列表滚到底自动加载下一页 */
export function useEndReached(onEnd: () => void, enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const cb = useRef(onEnd);
  cb.current = onEnd;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && cb.current(), {
      rootMargin: '400px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [enabled]);
  return ref;
}

/** 点赞的心：点了弹一下 */
export function LikeHeart({ on, n, size = 15 }: { on: boolean; n: number; size?: number }) {
  return (
    <span className={`cm-like${on ? ' on' : ''}`}>
      <Heart size={size} strokeWidth={2} />
      {n > 0 && <b>{count(n)}</b>}
    </span>
  );
}

/** 双列瀑布流：按封面宽高比把卡片分到较矮的那一列，列高差不多 */
export function Masonry({ items, render }: { items: Card[]; render: (c: Card, i: number) => ReactNode }) {
  const cols: [Card, number][][] = [[], []];
  const h = [0, 0];
  items.forEach((c, i) => {
    const ratio = c.cover ? Math.min(4 / 3, Math.max(3 / 4, c.cover.h / c.cover.w)) : 0.6;
    const k = h[0] <= h[1] ? 0 : 1;
    cols[k].push([c, i]);
    h[k] += ratio + 0.42; // 0.42 ≈ 标题和作者那一截
  });
  return (
    <div className="cm-mason">
      {cols.map((col, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 两列固定，用列号当 key
        <div key={k}>{col.map(([c, i]) => render(c, i))}</div>
      ))}
    </div>
  );
}

/** 封面高宽比限制在 3:4～4:3，太长太扁的图在列表里都难看 */
export const coverRatio = (c: Card) => (c.cover ? Math.min(4 / 3, Math.max(3 / 4, c.cover.h / c.cover.w)) : 1);

/** 瀑布流里的一张帖子卡：点图和标题进详情，点心点赞（onLike 不传就只显示数） */
export function NoteCard({ c, i, onOpen, onLike }: { c: Card; i: number; onOpen: () => void; onLike?: () => void }) {
  return (
    <article className="cm-note" style={{ '--i': Math.min(i, 8) } as React.CSSProperties}>
      <button type="button" className="cm-note-open" onClick={onOpen}>
        {c.cover && (
          <span className="cm-note-img" style={{ aspectRatio: `1 / ${coverRatio(c)}` }}>
            <img src={c.cover.url} alt="" loading="lazy" onLoad={(e) => e.currentTarget.classList.add('in')} />
            {c.images > 1 && <em>{c.images}</em>}
            {c.hidden && <em className="hid">已隐藏</em>}
          </span>
        )}
        <span className="cm-note-title">{c.title}</span>
      </button>
      <footer>
        <Avatar person={c.author} size={18} />
        <span className="cm-who">{c.author.nickname}</span>
        {c.author.store_id && <em className="cm-biz">商家</em>}
        {onLike ? (
          <button type="button" aria-label={c.liked ? '取消点赞' : '点赞'} onClick={onLike}>
            <LikeHeart on={c.liked} n={c.likes} />
          </button>
        ) : (
          <LikeHeart on={c.liked} n={c.likes} />
        )}
      </footer>
    </article>
  );
}

/** 一栏的列表：第一页、翻页、出错重试 */
export function usePaged<T extends { id: number }>(
  fetch: (before?: number) => Promise<{ items: T[]; next: number | null }>,
  key: string,
) {
  const [items, setItems] = useState<T[]>();
  const [next, setNext] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const fetchRef = useRef(fetch);
  fetchRef.current = fetch;
  const first = useCallback(() => {
    setError('');
    setItems(undefined);
    fetchRef.current().then(
      (r) => {
        setItems(r.items);
        setNext(r.next);
      },
      (e: Error) => setError(e.message),
    );
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 筛选条件变了（key）重新拉第一页
  useEffect(first, [key]);
  const more = () => {
    if (busy || next === null) return;
    setBusy(true);
    fetchRef.current(next).then(
      (r) => {
        setItems((list) => [...(list ?? []), ...r.items.filter((x) => !list?.some((y) => y.id === x.id))]);
        setNext(r.next);
        setBusy(false);
      },
      (e: Error) => {
        setError(e.message);
        setBusy(false);
      },
    );
  };
  return { items, setItems, next, error, first, more };
}
