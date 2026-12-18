import { BookOpen, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, IosSheet, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, createBook, getBooks, getMeta } from '../api';
import { Cover, Progress } from './Cover';
import { MemoirHeader, stagger, useMemoirDir } from './MemoirUi';
import { bookChanged, useBookChanges } from './sync';

export default function Home() {
  const [data, reload, error] = useLoad(getBooks);
  useBookChanges(reload);
  const [creating, setCreating] = useState(false);
  const dir = useMemoirDir();
  const start = () => setCreating(true);
  const items = data?.items ?? [];

  return (
    <div className="r-page mm-page">
      <MemoirHeader
        title="家族回忆录"
        fallback="/demo/svc"
        right={
          items.length > 0 ? (
            <button type="button" className="mm-circle-btn" aria-label="再建一本" onClick={start}>
              <Plus size={20} strokeWidth={2.2} />
            </button>
          ) : undefined
        }
      />
      <div className="r-scroll mm-scroll mm-shelf">
        <div className={dir}>
          {error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !data ? (
            <Skeleton>
              <Sk w="34%" h={28} r={8} />
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, marginTop: 24 }}>
                <Sk w={148} h={208} r={12} />
                <Sk w={160} h={24} r={7} />
                <Sk w={110} h={14} r={5} />
              </div>
            </Skeleton>
          ) : items.length === 0 ? (
            <div className="mm-opening mm-in" style={stagger(0)}>
              <Cover />
              <h2>故事，从哪一年讲起？</h2>
              <p>
                讲一段往事，配几张老照片。
                <br />
                和家人一起，把回忆写成书。
              </p>
              <Button onClick={start}>
                <Plus size={18} />
                建一本回忆录
              </Button>
              <small>同户家人可以一起阅读和编辑</small>
            </div>
          ) : items.length === 1 ? (
            <>
              <div className="mm-shelf-head mm-in" style={stagger(0)}>
                <h2>我家的书架</h2>
                <span>同户家人可一起编辑</span>
              </div>
              {items.map((b) => (
                <Link key={b.id} to={`${BASE}/book/${b.id}`} className="mm-spotlight mm-in" style={stagger(1)}>
                  <Cover book={b} />
                  <h3>{b.title}</h3>
                  {b.narrator && <span className="mm-spotlight-nar">{b.narrator} 口述</span>}
                  <Progress book={b} />
                  <span className="mm-spotlight-cta">
                    <BookOpen size={17} strokeWidth={2.2} />
                    {b.written > 0 ? '继续阅读与编辑' : '打开并开始讲述'}
                  </span>
                </Link>
              ))}
            </>
          ) : (
            <>
              <div className="mm-shelf-head mm-in" style={stagger(0)}>
                <h2>我家的书架</h2>
                <span>共 {items.length} 本</span>
              </div>
              <div className="mm-gallery">
                {items.map((b, i) => {
                  const pct = b.chapters ? Math.min(100, (b.written / b.chapters) * 100) : 0;
                  return (
                    <Link key={b.id} to={`${BASE}/book/${b.id}`} className="mm-gal-item mm-in" style={stagger(i + 1)}>
                      <Cover book={b} />
                      <h3>{b.title}</h3>
                      {b.narrator && <small>{b.narrator} 口述</small>}
                      <span className="mm-gal-bar" aria-hidden="true">
                        <i style={{ width: `${pct}%` }} />
                      </span>
                      <span className="mm-gal-meta">
                        {b.written}/{b.chapters} 章 · {b.words} 字
                      </span>
                    </Link>
                  );
                })}
              </div>
              <p className="mm-sub center" style={{ marginTop: 18 }}>
                同户家人可以一起阅读和编辑
              </p>
            </>
          )}
        </div>
        {creating && <NewBook onCancel={() => setCreating(false)} />}
      </div>
    </div>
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
      bookChanged(b.id);
      onCancel();
      nav(`${BASE}/book/${b.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  return (
    <IosSheet className="mm-sheet" title="新建回忆录" busy={busy} onClose={onCancel}>
      <div className="mm-form">
        <label>
          <span>书名</span>
          <input value={title} maxLength={meta?.limits.book_title ?? 30} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label>
          <span>讲述人</span>
          <input
            value={narrator}
            maxLength={meta?.limits.narrator ?? 20}
            placeholder="选填，如：外婆"
            onChange={(e) => setNarrator(e.target.value)}
          />
        </label>
        {meta && <p className="mm-sub">初始章节：{meta.default_chapters.join('、')}。之后可以调整。</p>}
        <Button block loading={busy} disabled={!title.trim()} onClick={go}>
          创建并打开
        </Button>
      </div>
    </IosSheet>
  );
}
