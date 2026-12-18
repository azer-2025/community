import { BookOpen, CalendarPlus, ChevronRight, Mic, Pencil, Plus, Printer, Sparkles } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, IosSheet, Pill, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { askButler, sendToFamilyPlan } from '../../../lib/link-bus';
import { addChapter, BASE, type Book as BookT, deleteBook, editBook, getBook } from '../api';
import { Cover, Progress } from './Cover';
import { MemoirGlassMenu, MemoirHeader, type MemoirMenuItem, stagger, useMemoirDir } from './MemoirUi';
import { bookChanged, useBookChanges } from './sync';

/** 一本回忆录：居中封面卡、一键继续讲述、章节目录、加章、成书预览、印制申请。 */
export default function Book() {
  const { id = '' } = useParams();
  const [book, reload, error] = useLoad(() => getBook(id), [id]);
  useBookChanges(reload, Number(id));
  const [editing, setEditing] = useState(false);
  const nav = useNavigate();
  const dir = useMemoirDir();

  const menuItems: MemoirMenuItem[] = book
    ? [
        {
          key: 'ai',
          label: '问 AI 管家想采访提纲',
          icon: <Sparkles size={16} strokeWidth={2} />,
          onClick: () =>
            askButler(nav, {
              prompt: `我正在编写家族回忆录《${book.title}》，讲述人是 ${book.narrator || '家里长辈'}，目前已整理 ${book.chapters ?? 0} 个章节。帮我拟 5 个温暖好聊的采访问题。`,
              source: { kind: 'link', label: '家族回忆录', to: `${BASE}/book/${book.id}` },
            }),
        },
        {
          key: 'plan',
          label: '约长辈录制进家庭规划',
          icon: <CalendarPlus size={16} strokeWidth={2} />,
          onClick: () =>
            sendToFamilyPlan(nav, {
              title: `录制回忆录 · 《${book.title}》`,
              content: `抽 30 分钟陪 ${book.narrator || '长辈'} 聊一段往事并录音整理成新章节。`,
              source: { kind: 'link', label: '家族回忆录', to: `${BASE}/book/${book.id}` },
            }),
        },
        {
          key: 'album',
          label: '去 AI 相册找老照片',
          icon: <BookOpen size={16} strokeWidth={2} />,
          onClick: () => nav('/s/album/'),
        },
        {
          key: 'edit',
          label: '改书名与讲述人',
          icon: <Pencil size={16} strokeWidth={2} />,
          onClick: () => setEditing(true),
        },
        {
          key: 'preview',
          label: '成书预览',
          icon: <BookOpen size={16} strokeWidth={2} />,
          dividerBefore: true,
          onClick: () => nav(`${BASE}/book/${book.id}/preview`),
        },
        {
          key: 'print',
          label: '印制成书',
          icon: <Printer size={16} strokeWidth={2} />,
          onClick: () => nav(`${BASE}/book/${book.id}/print`),
        },
      ]
    : [];

  return (
    <div className="r-page mm-page">
      <MemoirHeader
        title="回忆录"
        fallback={BASE}
        right={menuItems.length > 0 ? <MemoirGlassMenu items={menuItems} /> : undefined}
      />
      <div className="r-scroll mm-scroll">
        <div className={dir}>
          {error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !book ? (
            <BookSkeleton />
          ) : (
            <Body key={book.id} book={book} editing={editing} setEditing={setEditing} />
          )}
        </div>
      </div>
    </div>
  );
}

function BookSkeleton() {
  return (
    <Skeleton>
      <div className="mm-book-hero">
        <Sk w={124} h={174} r={12} />
        <Sk w={160} h={24} r={7} />
        <Sk w={96} h={14} r={5} />
        <Sk w="100%" h={44} r={22} style={{ marginTop: 10 }} />
      </div>
      <div className="mm-card" style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
        <Sk w="78%" h={18} r={6} />
        <Sk w="62%" h={18} r={6} />
        <Sk w="84%" h={18} r={6} />
      </div>
    </Skeleton>
  );
}

function Body({ book, editing, setEditing }: { book: BookT; editing: boolean; setEditing: (v: boolean) => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const [adding, setAdding] = useState(false);
  const [title, setTitle] = useState('');
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [bookTitle, setBookTitle] = useState(book.title);
  const [narrator, setNarrator] = useState(book.narrator);
  const [busy, setBusy] = useState(false);

  const nextChapter = book.chapter_list.find((c) => !c.has_text) ?? book.chapter_list[0];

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
      <section className="mm-book-hero mm-in" style={stagger(0)}>
        <Cover book={book} />
        <h2>{book.title}</h2>
        {book.narrator && <span className="mm-book-hero-nar">{book.narrator} 口述</span>}
        <Progress book={book} />
        <div className="mm-book-hero-btns">
          {nextChapter ? (
            <Link to={`${BASE}/chapter/${nextChapter.id}`} className="r-btn primary">
              <Mic size={16} strokeWidth={2.2} />
              {book.written > 0 ? '继续讲述' : '开始讲述'}
            </Link>
          ) : (
            <Button onClick={() => setAdding(true)}>
              <Plus size={16} strokeWidth={2.2} />
              加第一章
            </Button>
          )}
          <Link to={`${BASE}/book/${book.id}/preview`} className="r-btn ghost">
            <BookOpen size={16} strokeWidth={2} />
            成书预览
          </Link>
        </div>
      </section>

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

      <div className="mm-heading mm-in" style={stagger(1)}>
        <h2>目录</h2>
        <button type="button" className="mm-link" onClick={() => setAdding(true)} disabled={book.chapters >= 20}>
          <Plus size={17} />
          {book.chapters >= 20 ? '已满 20 章' : '加一章'}
        </button>
      </div>
      {!book.chapter_list.length ? (
        <p className="mm-sub center">还没有章节，点「加一章」开始讲述。</p>
      ) : (
        <div className="mm-card mm-in" style={stagger(2)}>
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
        </div>
      )}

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
        <div className="mm-in" style={stagger(3)}>
          <div className="mm-heading">
            <h2>印制申请</h2>
          </div>
          <div className="mm-card">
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
          </div>
        </div>
      )}
    </>
  );
}
