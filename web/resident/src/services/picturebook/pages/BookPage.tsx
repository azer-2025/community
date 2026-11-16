import { Brush, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad, useToast } from '../../../components';
import { isLocked } from '../../../kids/api';
import { useKidsClock } from '../../../kids/KidsClock';
import { answer, type Book, deleteBook, getBook, redraw } from '../api';
import { Reader } from './parts';
import { Quiz } from './Quiz';

const POLL_MS = 3000;

/** 一本绘本：写故事、画插图时每 3 秒查一次（画好一页显示一页）；做好了翻页读、读完答题；补画、删书。 */
export default function BookPage() {
  const id = Number(useParams().id);
  const toast = useToast();
  const navigate = useNavigate();
  const { refresh } = useKidsClock();
  const [loaded, reload, error] = useLoad(() => getBook(id), [id]);
  const [b, setB] = useState<Book | null>(null);
  const [pollError, setPollError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (loaded) setB(loaded);
  }, [loaded]);
  const making = b?.status === 'writing' || b?.status === 'drawing';
  useEffect(() => {
    if (!making) return;
    const t = window.setInterval(() => {
      getBook(id).then(
        (x) => {
          setB(x);
          setPollError('');
        },
        (e: Error) => setPollError(e.message),
      );
    }, POLL_MS);
    return () => window.clearInterval(t);
  }, [making, id]);

  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!b) return <BookSkeleton />;

  const fail = (e: unknown) => {
    if (isLocked(e)) refresh();
    else toast((e as Error).message, 'err');
  };
  const doRedraw = async () => {
    setBusy(true);
    try {
      setB(await redraw(b.id));
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm('从书架上删掉这本书？')) return;
    try {
      await deleteBook(b.id);
      navigate('/s/picturebook/', { replace: true });
    } catch (e) {
      fail(e);
    }
  };
  const submit = async (answers: number[]) => {
    try {
      return (await answer(b.id, answers)).questions ?? null;
    } catch (e) {
      fail(e);
      return null;
    }
  };

  const failedPages = (b.pages ?? []).filter((p) => p.status === 'failed').length;
  const canRemove = b.status === 'done' || b.status === 'failed' || b.status === 'blocked';

  return (
    <div className="r-page pb-page-root">
      <NavBar
        title={b.title}
        right={
          canRemove ? (
            <button type="button" className="pb-del" onClick={remove} aria-label="删掉这本书">
              <Trash2 size={18} />
            </button>
          ) : null
        }
      />
      <div className="r-scroll">
        {b.status === 'writing' && (
          <div className="r-card pb-wait kd-rise">
            <span className="pb-quill" />
            <strong>正在写《{b.hero}》的故事…</strong>
            <small>大约十几秒，写好就能先读文字，插图一页页画出来</small>
            {pollError && <small className="pb-err">查进度没连上：{pollError}，会自动再试</small>}
          </div>
        )}
        {(b.status === 'failed' || b.status === 'blocked') && (
          <div className="r-card pb-wait kd-rise">
            <strong>{b.error || '这本书没做出来'}</strong>
            <Button kind="ghost" onClick={() => navigate('/s/picturebook/')}>
              换个主题再做一本
            </Button>
          </div>
        )}
        {(b.status === 'drawing' || b.status === 'done') && (
          <>
            {b.status === 'drawing' && (
              <p className="pb-progress">
                <span className="r-spinner" />
                插图画好了 {b.drawn}/{b.page_count} 页，可以先读起来
              </p>
            )}
            <Reader
              book={b}
              end={
                b.status === 'done' ? (
                  <Quiz questions={b.questions ?? []} answered={b.answers ?? []} submit={submit} />
                ) : (
                  <div className="pb-wait">插图还在画，画完就能答题啦</div>
                )
              }
            />
            {b.status === 'done' && failedPages > 0 && (
              <div className="pb-redraw">
                <Button kind="ghost" block onClick={doRedraw} loading={busy}>
                  <Brush size={16} />有 {failedPages} 页插图没画出来，补画插图
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** 读绘本：方形插图、三行大字故事、读给我听/自动读两个按钮、翻页（左右圆钮 + 页点） */
function BookSkeleton() {
  return (
    <div className="r-page pb-page-root">
      <NavBar title="绘本" />
      <Skeleton className="r-scroll">
        <div className="pb-reader">
          <div className="pb-page">
            <Sk w="100%" r={20} style={{ aspectRatio: '1' }} />
            <SkText widths={['96%', '90%', '54%']} size={20} gap={15} style={{ padding: '4px 0' }} />
            <div className="pb-tools">
              <Sk w={118} h={40} r={20} />
              <Sk w={132} h={40} r={20} />
            </div>
          </div>
          <div className="pb-nav">
            <Sk w={48} h={48} r="50%" />
            <Sk w={110} h={8} r={4} />
            <Sk w={48} h={48} r="50%" />
          </div>
        </div>
      </Skeleton>
    </div>
  );
}
