import { ChevronRight, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, ErrorState, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { BASE, createBook, getBooks, getMeta } from '../api';
import { IosSheet } from '../MemoirControls';
import { NavBar } from '../MemoirNavBar';
import { Cover, Progress } from './Cover';
import { bookChanged, useBookChanges } from './sync';

export default function Home() {
  const [data, reload, error] = useLoad(getBooks);
  useBookChanges(reload);
  const [creating, setCreating] = useState(false);
  const start = () => setCreating(true);
  return (
    <div className="r-page mm-page">
      <NavBar title="家族回忆录" compact />
      <div className="r-scroll mm-scroll mm-shelf">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <Skeleton>
            <Sk w="34%" h={30} />
            <div className="mm-book">
              <Sk w="30%" h={132} />
              <div className="mm-book-info">
                <Sk w="80%" h={23} />
                <Sk w="45%" h={15} />
                <Sk w="90%" h={8} />
              </div>
            </div>
          </Skeleton>
        ) : !data.items.length ? (
          <div className="mm-opening mm-in">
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
        ) : (
          <>
            <div className="mm-heading">
              <h2>我家的书架</h2>
              <button type="button" className="mm-link" onClick={start}>
                <Plus size={19} />
                再建一本
              </button>
            </div>
            <p className="mm-sub">共 {data.items.length} 本 · 同户家人可一起编辑</p>
            {data.items.map((b) => (
              <Link key={b.id} to={`${BASE}/book/${b.id}`} className="mm-book mm-in">
                <Cover book={b} />
                <div className="mm-book-info">
                  <h3>{b.title}</h3>
                  {b.narrator && <small>{b.narrator} 口述</small>}
                  <Progress book={b} />
                </div>
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            ))}
          </>
        )}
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
