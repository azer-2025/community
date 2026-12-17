import { BookOpen, ChevronRight, Pencil, Plus, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { addChapter, BASE, type Book as BookT, deleteBook, editBook, getBook } from '../api';
import { IosSheet } from '../MemoirControls';
import { NavBar } from '../MemoirNavBar';
import { Cover, Progress } from './Cover';
import { bookChanged, useBookChanges } from './sync';

/** 一本回忆录：章节列表（录了没有、写好没有、几张照片）、加章、成书预览、印制申请。 */
export default function Book() {
  const { id = '' } = useParams();
  const [book, reload, error] = useLoad(() => getBook(id), [id]);
  useBookChanges(reload, Number(id));
  return (
    <div className="r-page mm-page">
      <NavBar title="回忆录" compact />
      <div className="r-scroll mm-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !book ? (
          <BookSkeleton />
        ) : (
          <Body key={book.id} book={book} />
        )}
      </div>
    </div>
  );
}

function BookSkeleton() {
  return (
    <Skeleton>
      <div className="mm-book">
        <Sk w="30%" h={132} />
        <div className="mm-book-info">
          <Sk w="80%" h={24} />
          <Sk w="48%" h={14} />
          <Sk w="95%" h={6} />
        </div>
      </div>
      <div className="mm-actions">
        <Sk w="48%" h={48} />
        <Sk w="48%" h={48} />
      </div>
      <div className="mm-heading">
        <Sk w="28%" h={20} />
      </div>
      <Sk w="86%" h={18} />
      <Sk w="66%" h={14} />
    </Skeleton>
  );
}

function Body({ book }: { book: BookT }) {
  const toast = useToast();
  const nav = useNavigate();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [editing, setEditing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [bookTitle, setBookTitle] = useState(book.title);
  const [narrator, setNarrator] = useState(book.narrator);
  const [busy, setBusy] = useState(false);

  const add = async () => {
    setBusy(true);
    try {
      const c = await addChapter(book.id, title.trim());
      bookChanged(book.id);
      setBusy(false);
      setTitle('');
      setAdding(false);
      nav(`${BASE}/chapter/${c.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      await editBook(book.id, bookTitle.trim(), narrator.trim());
      setEditing(false);
      setConfirmRemove(false);
      bookChanged(book.id);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    try {
      await deleteBook(book.id);
      bookChanged(book.id);
      toast('已删掉这本回忆录');
      nav(BASE, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  const cancelEdit = () => {
    setConfirmRemove(false);
    setEditing(false);
    setBookTitle(book.title);
    setNarrator(book.narrator);
  };
  return (
    <>
      <div className="mm-book">
        <Cover book={book} />
        <div className="mm-book-info">
          <h2>{book.title}</h2>
          {book.narrator && <small>{book.narrator} 口述</small>}
          <Progress book={book} />
        </div>
        <button type="button" className="mm-icon" aria-label="改书名" onClick={() => setEditing(true)}>
          <Pencil size={17} />
        </button>
      </div>
      {editing && (
        <IosSheet title="编辑回忆录" className="mm-sheet" busy={busy} onClose={cancelEdit}>
          <div className="mm-form">
            <label>
              <span>书名</span>
              <input value={bookTitle} maxLength={30} onChange={(e) => setBookTitle(e.target.value)} />
            </label>
            <label>
              <span>讲述人</span>
              <input value={narrator} maxLength={20} onChange={(e) => setNarrator(e.target.value)} />
            </label>
            {confirmRemove ? (
              <div className="mm-confirm-box" role="alert">
                <p>删除《{book.title}》？所有章节的口述、正文和照片都将删除，无法恢复。</p>
                <div className="mm-row">
                  <Button kind="ghost" disabled={busy} onClick={() => setConfirmRemove(false)}>
                    保留这本
                  </Button>
                  <Button kind="danger" loading={busy} onClick={() => void remove()}>
                    确认删除
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <Button block disabled={!bookTitle.trim()} loading={busy} onClick={save}>
                  保存
                </Button>
                <button type="button" className="mm-danger" disabled={busy} onClick={() => setConfirmRemove(true)}>
                  删掉这本
                </button>
              </>
            )}
          </div>
        </IosSheet>
      )}
      <div className="mm-actions">
        <Link to={`${BASE}/book/${book.id}/preview`} className="r-btn primary">
          <BookOpen size={18} />
          成书预览
        </Link>
        <Link to={`${BASE}/book/${book.id}/print`} className="r-btn ghost">
          <Printer size={18} />
          印制成书
        </Link>
      </div>
      <div className="mm-heading">
        <h2>目录</h2>
        <button type="button" className="mm-link" onClick={() => setAdding(true)} disabled={book.chapters >= 20}>
          <Plus size={18} />
          {book.chapters >= 20 ? '已满 20 章' : '加一章'}
        </button>
      </div>
      {!book.chapter_list.length && <p className="mm-sub center">还没有章节，点「加一章」开始讲述。</p>}
      <ol className="mm-chapters">
        {book.chapter_list.map((c, i) => (
          <li key={c.id}>
            <Link to={`${BASE}/chapter/${c.id}`}>
              <span className="mm-no">{String(i + 1).padStart(2, '0')}</span>
              <div>
                <b>{c.title}</b>
                {c.excerpt && <p>{c.excerpt}</p>}
                <small>
                  {[
                    c.has_text ? `${c.words} 字` : '',
                    c.has_raw ? (c.has_text ? '有口述' : '口述待整理') : '',
                    c.photos ? `${c.photos} 张照片` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ') || '待讲述'}
                </small>
              </div>
              <ChevronRight size={17} />
            </Link>
          </li>
        ))}
      </ol>
      {adding && (
        <IosSheet className="mm-sheet" title="加一章" busy={busy} onClose={() => setAdding(false)}>
          <div className="mm-form">
            <label>
              <span>章节名</span>
              <input
                value={title}
                maxLength={20}
                placeholder="如：当兵那几年"
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <Button block loading={busy} disabled={!title.trim()} onClick={add}>
              创建并讲述
            </Button>
          </div>
        </IosSheet>
      )}
      {book.prints.length > 0 && (
        <>
          <h2 className="mm-h2">印制申请</h2>
          <ul className="mm-prints">
            {book.prints.map((p) => (
              <li key={p.id}>
                <div>
                  <b>
                    {p.size_text} × {p.copies} 本
                  </b>
                  <small>
                    {p.contact} · {p.created_at.slice(0, 10)}
                  </small>
                </div>
                <Pill tone={p.status === 'submitted' ? 'blue' : p.status === 'done' ? 'green' : 'gray'}>
                  {p.status_text}
                </Pill>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}
