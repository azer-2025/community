import { Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, createBook, getBooks, getMeta } from '../api';

/** 我家的回忆录：同户的家人一起录、一起看。没有的话先建一本，按童年、求学、工作……分好章。 */
export default function Home() {
  const [data, reload, error] = useLoad(getBooks);
  const [creating, setCreating] = useState(false);
  return (
    <div className="r-page mm-page">
      <NavBar title="家族回忆录" />
      <div className="r-scroll mm-scroll">
        <div className="mm-hero">
          <Emoji e="📖" size={24} tile={44} color="#fff" />
          <div>
            <h2>把老人的故事留下来</h2>
            <p>老人对着手机讲，AI 把口述整理成通顺的文章，配上老照片，排成一本书，还能印出来。</p>
          </div>
        </div>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <BooksSkeleton />
        ) : (
          <>
            {data.items.map((b, i) => (
              <Link
                key={b.id}
                to={`${BASE}/book/${b.id}`}
                className="mm-book mm-in"
                style={{ '--i': i } as React.CSSProperties}
              >
                <div className="mm-spine">
                  {b.cover ? <img src={b.cover} alt="" /> : <span>{b.title.slice(0, 1)}</span>}
                </div>
                <div className="mm-book-info">
                  <b>{b.title}</b>
                  {b.narrator && <small>讲述人：{b.narrator}</small>}
                  <div className="mm-progress">
                    <i style={{ width: `${b.chapters ? (b.written / b.chapters) * 100 : 0}%` }} />
                  </div>
                  <small>
                    写好 {b.written}/{b.chapters} 章 · {b.words} 字 · {b.photos} 张照片
                  </small>
                </div>
              </Link>
            ))}
            {creating ? (
              <NewBook onCancel={() => setCreating(false)} />
            ) : (
              <button type="button" className="mm-add" onClick={() => setCreating(true)}>
                <Plus size={20} />
                {data.items.length ? '再建一本' : '建一本回忆录'}
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 书还没回来：一本书的卡（书脊、书名、讲述人、进度条、写好几章几字几张照片） */
function BooksSkeleton() {
  return (
    <Skeleton>
      <div className="mm-book">
        <Sk w={64} h={86} r="4px 8px 8px 4px" />
        <div className="mm-book-info">
          <Sk w="40%" h={17} r={6} style={{ margin: '3px 0' }} />
          <Sk w="44%" h={13} r={5} style={{ margin: '2px 0' }} />
          <Sk w="100%" h={6} r={3} style={{ marginTop: 4 }} />
          <Sk w="66%" h={13} r={5} style={{ margin: '2px 0' }} />
        </div>
      </div>
    </Skeleton>
  );
}

function NewBook({ onCancel }: { onCancel: () => void }) {
  const [meta] = useLoad(getMeta);
  const toast = useToast();
  const nav = useNavigate();
  const [title, setTitle] = useState('我这一辈子');
  const [narrator, setNarrator] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const b = await createBook(title.trim(), narrator.trim());
      nav(`${BASE}/book/${b.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <div className="mm-card mm-form">
      <label>
        <span>书名</span>
        <input value={title} maxLength={meta?.limits.book_title ?? 30} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        <span>讲述人</span>
        <input
          value={narrator}
          maxLength={meta?.limits.narrator ?? 20}
          placeholder="如：爷爷 王建国"
          onChange={(e) => setNarrator(e.target.value)}
        />
      </label>
      {meta && <p className="mm-sub">先分好这几章，之后可以改名、加章：{meta.default_chapters.join('、')}</p>}
      <div className="mm-row">
        <Button kind="ghost" onClick={onCancel}>
          取消
        </Button>
        <Button loading={busy} disabled={!title.trim()} onClick={go}>
          建好了
        </Button>
      </div>
    </div>
  );
}
