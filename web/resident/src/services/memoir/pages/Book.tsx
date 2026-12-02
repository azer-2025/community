import { BookOpen, ChevronRight, Pencil, Plus, Printer } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, Emoji, ErrorState, NavBar, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { addChapter, BASE, type Book as BookT, deleteBook, editBook, getBook } from '../api';

/** 一本回忆录：章节列表（录了没有、写好没有、几张照片）、加章、成书预览、印制申请。 */
export default function Book() {
  const { id = '' } = useParams();
  const [book, reload, error] = useLoad(() => getBook(id), [id]);
  return (
    <div className="r-page mm-page">
      <NavBar title={book?.title ?? '回忆录'} />
      <div className="r-scroll mm-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !book ? (
          <BookSkeleton />
        ) : (
          <Body book={book} reload={reload} />
        )}
      </div>
    </div>
  );
}

/** 书还没回来：封面卡 + 成书预览/印制成书两个按钮 + 章节列表 */
function BookSkeleton() {
  return (
    <Skeleton>
      <div className="mm-cover">
        <Sk w={130} h={24} r={7} style={{ margin: '6px auto 12px' }} />
        <Sk w={150} h={15} r={5} style={{ margin: '0 auto 16px' }} />
        <div className="mm-stats">
          <Sk w={76} h={15} r={5} />
          <Sk w={56} h={15} r={5} />
          <Sk w={70} h={15} r={5} />
        </div>
      </div>
      <div className="mm-actions">
        <span className="mm-action">
          <BookOpen size={20} />
          成书预览
        </span>
        <span className="mm-action">
          <Printer size={20} />
          印制成书
        </span>
      </div>
      <h2 className="mm-h2">章节</h2>
      <ul className="mm-chapters">
        {['14%', '14%', '14%', '14%', '14%'].map((w, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位行，顺序不变
          <li key={k}>
            <span className="mm-sk-ch">
              <Sk w={30} h={30} r="50%" />
              <div>
                <Sk w={w} h={17} r={6} style={{ margin: '3px 0 6px' }} />
                <Sk w={k < 3 ? '86%' : '30%'} h={13} r={5} style={{ margin: '2px 0' }} />
                {k < 3 && (
                  <span className="mm-flags">
                    <Sk w={62} h={20} r={6} />
                    <Sk w={56} h={20} r={6} />
                  </span>
                )}
              </div>
              <ChevronRight size={18} />
            </span>
          </li>
        ))}
      </ul>
    </Skeleton>
  );
}

function Body({ book, reload }: { book: BookT; reload: () => void }) {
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
      reload();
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
      toast('已删掉这本回忆录');
      nav(BASE, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  return (
    <>
      <div className="mm-cover">
        {editing ? (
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
                <p>确定删掉《{book.title}》？口述、正文和照片都会删掉，无法恢复。</p>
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
              <div className="mm-row">
                <Button kind="ghost" disabled={busy} onClick={() => setEditing(false)}>
                  取消
                </Button>
                <Button kind="danger" disabled={busy} onClick={() => setConfirmRemove(true)}>
                  删掉这本
                </Button>
                <Button loading={busy} onClick={save}>
                  保存
                </Button>
              </div>
            )}
          </div>
        ) : (
          <>
            <button type="button" className="mm-edit" aria-label="改书名" onClick={() => setEditing(true)}>
              <Pencil size={16} />
            </button>
            <h1>{book.title}</h1>
            {book.narrator && <p>讲述人 · {book.narrator}</p>}
            <div className="mm-stats">
              <span>
                <b>{book.written}</b>/{book.chapters} 章写好
              </span>
              <span>
                <b>{book.words}</b> 字
              </span>
              <span>
                <b>{book.photos}</b> 张照片
              </span>
            </div>
          </>
        )}
      </div>

      <div className="mm-actions">
        <Link to={`${BASE}/book/${book.id}/preview`} className="mm-action">
          <BookOpen size={20} />
          成书预览
        </Link>
        <Link to={`${BASE}/book/${book.id}/print`} className="mm-action">
          <Printer size={20} />
          印制成书
        </Link>
      </div>

      <h2 className="mm-h2">章节</h2>
      <ul className="mm-chapters">
        {book.chapter_list.map((c, i) => (
          <li key={c.id}>
            <Link to={`${BASE}/chapter/${c.id}`}>
              <span className="mm-no">{i + 1}</span>
              <div>
                <b>{c.title}</b>
                <small>{c.excerpt || (c.has_raw ? '录了口述，还没整理' : '还没开始讲')}</small>
                <div className="mm-flags">
                  {c.has_raw && (
                    <span>
                      <Emoji e="🎙️" size={13} />
                      有口述
                    </span>
                  )}
                  {c.has_text && (
                    <span className="ok">
                      <Emoji e="📝" size={13} />
                      {c.words} 字
                    </span>
                  )}
                  {c.photos > 0 && (
                    <span>
                      <Emoji e="🖼️" size={13} />
                      {c.photos}
                    </span>
                  )}
                </div>
              </div>
              <ChevronRight size={18} />
            </Link>
          </li>
        ))}
      </ul>
      {adding ? (
        <div className="mm-card mm-form">
          <label>
            <span>新章节</span>
            <input
              value={title}
              maxLength={20}
              placeholder="如：当兵那几年"
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <div className="mm-row">
            <Button kind="ghost" onClick={() => setAdding(false)}>
              取消
            </Button>
            <Button loading={busy} disabled={!title.trim()} onClick={add}>
              加上
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" className="mm-add" onClick={() => setAdding(true)}>
          <Plus size={20} />
          加一章
        </button>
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
