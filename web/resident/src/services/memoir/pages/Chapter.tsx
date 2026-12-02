import { Camera, ChevronDown, Images, Mic, Pencil, Play, RotateCcw, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { uploadPhoto } from '../../../api/uploads';
import {
  Button,
  ErrorState,
  NavBar,
  Sk,
  Skeleton,
  SkText,
  Spinner,
  shrinkPhoto,
  useLoad,
  useToast,
} from '../../../components';
import {
  type AlbumPhoto,
  addNote,
  addPhoto,
  BASE,
  type Chapter as ChapterT,
  deleteChapter,
  deletePhoto,
  editCaption,
  editChapter,
  errText,
  fetchSharedPhotoBlob,
  fetchSharedStoryAudioBlob,
  getAlbumPhotos,
  getChapter,
  getSharedBook,
  getSharedBooks,
  getSharedStories,
  type SharedPhotoItem,
  type SharedStoryItem,
  sendVoice,
  writeChapter,
} from '../api';
import { Recorder } from './Recorder';

const PHOTOS_MAX = 6;
const WRITE_MIN = 20;

/** 一章：录音口述 / 打字 → AI 整理成第一人称正文 → 改正文 → 配老照片（现拍、本户 AI 相册或家庭共享相册含原声故事）。 */
export default function Chapter() {
  const { id = '' } = useParams();
  const [loaded, reload, error] = useLoad(() => getChapter(id), [id]);
  const [data, setData] = useState<ChapterT>();
  const c = data?.id === Number(id) ? data : loaded;
  return (
    <div className="r-page mm-page">
      <NavBar title={c?.title ?? '章节'} />
      <div className="r-scroll mm-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !c ? (
          <ChapterSkeleton />
        ) : (
          <Body key={c.id} c={c} onChange={setData} />
        )}
      </div>
    </div>
  );
}

/** 一章还没回来：书名 + 章名，「① 讲一讲」卡，「② 整理成文」卡 */
function ChapterSkeleton() {
  return (
    <Skeleton>
      <div className="mm-chapter-head">
        <Sk w={110} h={13} r={5} style={{ margin: '3px 0 10px' }} />
        <Sk w={96} h={26} r={7} style={{ margin: '4px 0' }} />
      </div>
      <section className="mm-card">
        <h2 className="mm-card-title">① 讲一讲</h2>
        <div className="mm-rec">
          <Sk w={84} h={84} r="50%" />
          <Sk w={130} h={17} r={6} style={{ marginTop: 10 }} />
          <Sk w={200} h={13} r={5} style={{ marginTop: 4 }} />
        </div>
        <Sk w={170} h={15} r={5} style={{ margin: '18px auto 4px' }} />
        <div className="mm-raw">
          <Sk w={120} h={15} r={5} style={{ margin: '9px 0' }} />
        </div>
      </section>
      <section className="mm-card">
        <h2 className="mm-card-title">② 整理成文</h2>
        <Sk w="100%" h={50} r={12} />
        <div className="mm-sk-text">
          <SkText widths={['88%', '92%', '20%', '0', '90%', '86%', '94%']} size={16} gap={13} />
        </div>
      </section>
    </Skeleton>
  );
}

/** 相册抽屉还没回来：四列方格照片 */
function AlbumSkeleton() {
  return (
    <Skeleton className="mm-album">
      {Array.from({ length: 12 }, (_, k) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位格，顺序不变
        <Sk key={k} w="100%" r={6} style={{ aspectRatio: '1' }} />
      ))}
    </Skeleton>
  );
}

function Body({ c, onChange }: { c: ChapterT; onChange: (c: ChapterT) => void }) {
  const toast = useToast();
  const nav = useNavigate();
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState('');
  const [typing, setTyping] = useState(false);
  const [showRaw, setShowRaw] = useState(false);
  const [rawDraft, setRawDraft] = useState<string | null>(null);
  const [text, setText] = useState(c.text);
  const [title, setTitle] = useState<string | null>(null);
  const [confirmRewrite, setConfirmRewrite] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const dirty = text !== c.text;

  const run = async (key: string, job: () => Promise<ChapterT>, ok?: string) => {
    setBusy(key);
    try {
      const next = await job();
      onChange(next);
      if (ok) toast(ok);
      return next;
    } catch (e) {
      toast(errText(e), 'err');
      return null;
    } finally {
      setBusy('');
    }
  };

  const onVoice = async (audio: Blob, ext: string) => {
    setBusy('voice');
    try {
      const r = await sendVoice(c.id, audio, ext);
      onChange(r.chapter);
      toast(`记下了：${r.heard.slice(0, 18)}${r.heard.length > 18 ? '…' : ''}`);
    } catch (e) {
      toast(errText(e), 'err');
    } finally {
      setBusy('');
    }
  };

  const doWrite = async () => {
    setConfirmRewrite(false);
    const next = await run('write', () => writeChapter(c.id), '整理好了，看看哪里要改');
    if (next) setText(next.text);
  };

  const remove = async () => {
    setBusy('delete');
    try {
      await deleteChapter(c.id);
      nav(`${BASE}/book/${c.book_id}`, { replace: true });
    } catch (e) {
      toast(errText(e), 'err');
      setBusy('');
    }
  };

  return (
    <>
      <div className="mm-chapter-head">
        {title === null ? (
          <>
            <small>《{c.book_title}》</small>
            <h1>
              {c.title}
              <button type="button" aria-label="改章节名" onClick={() => setTitle(c.title)}>
                <Pencil size={15} />
              </button>
            </h1>
          </>
        ) : (
          <div className="mm-inline">
            <input value={title} maxLength={20} onChange={(e) => setTitle(e.target.value)} />
            <Button kind="ghost" onClick={() => setTitle(null)}>
              取消
            </Button>
            <Button
              loading={busy === 'title'}
              disabled={!title.trim()}
              onClick={async () =>
                (await run('title', () => editChapter(c.id, { title: title.trim() }))) && setTitle(null)
              }
            >
              保存
            </Button>
          </div>
        )}
      </div>

      <section className="mm-card">
        <h2 className="mm-card-title">① 讲一讲</h2>
        <Recorder busy={busy === 'voice'} onDone={onVoice} />
        {typing ? (
          <div className="mm-note">
            <textarea
              rows={4}
              value={note}
              maxLength={2000}
              placeholder="家人帮着打字也行，想到什么写什么"
              onChange={(e) => setNote(e.target.value)}
            />
            <div className="mm-row">
              <Button kind="ghost" onClick={() => setTyping(false)}>
                收起
              </Button>
              <Button
                loading={busy === 'note'}
                disabled={!note.trim()}
                onClick={async () => (await run('note', () => addNote(c.id, note.trim()), '记下了')) && setNote('')}
              >
                记下这段
              </Button>
            </div>
          </div>
        ) : (
          <button type="button" className="mm-link" onClick={() => setTyping(true)}>
            不方便说话？打字记一段
          </button>
        )}
        {c.raw && (
          <div className="mm-raw">
            <button type="button" className="mm-raw-toggle" onClick={() => setShowRaw((s) => !s)}>
              口述记录 · {c.raw.length} 字
              <ChevronDown size={16} className={showRaw ? 'up' : ''} />
            </button>
            {showRaw &&
              (rawDraft === null ? (
                <>
                  <p>{c.raw}</p>
                  <button type="button" className="mm-link" onClick={() => setRawDraft(c.raw)}>
                    有认错的字？改一改
                  </button>
                </>
              ) : (
                <div className="mm-note">
                  <textarea rows={8} value={rawDraft} onChange={(e) => setRawDraft(e.target.value)} />
                  <div className="mm-row">
                    <Button kind="ghost" onClick={() => setRawDraft(null)}>
                      取消
                    </Button>
                    <Button
                      loading={busy === 'raw'}
                      onClick={async () =>
                        (await run('raw', () => editChapter(c.id, { raw: rawDraft }), '改好了')) && setRawDraft(null)
                      }
                    >
                      保存
                    </Button>
                  </div>
                </div>
              ))}
          </div>
        )}
      </section>

      <section className="mm-card">
        <h2 className="mm-card-title">② 整理成文</h2>
        {confirmRewrite ? (
          <div className="mm-confirm-box" role="alert">
            <p>重新整理会用最新口述覆盖现在的正文，确定继续吗？</p>
            <div className="mm-row">
              <Button kind="ghost" onClick={() => setConfirmRewrite(false)}>
                先保留正文
              </Button>
              <Button loading={busy === 'write'} onClick={() => void doWrite()}>
                确认重新整理
              </Button>
            </div>
          </div>
        ) : (
          <Button
            kind={c.text ? 'ghost' : 'primary'}
            block
            loading={busy === 'write'}
            disabled={c.raw.length < WRITE_MIN}
            onClick={() => {
              if (c.text) setConfirmRewrite(true);
              else void doWrite();
            }}
          >
            <Sparkles size={18} />
            {busy === 'write' ? 'AI 正在整理…' : c.text ? '按口述重新整理' : 'AI 整理成文'}
          </Button>
        )}
        {c.raw.length < WRITE_MIN && <p className="mm-sub">先讲几句（至少 {WRITE_MIN} 个字），再让 AI 整理</p>}
        {(c.text || dirty) && (
          <>
            <textarea className="mm-text" rows={12} value={text} onChange={(e) => setText(e.target.value)} />
            {c.ai_footer && <p className="mm-ai">{c.ai_footer}</p>}
            {dirty && (
              <div className="mm-row">
                <Button kind="ghost" onClick={() => setText(c.text)}>
                  不改了
                </Button>
                <Button
                  loading={busy === 'text'}
                  onClick={() => run('text', () => editChapter(c.id, { text }), '保存好了')}
                >
                  保存正文
                </Button>
              </div>
            )}
          </>
        )}
        {!c.text && !dirty && c.raw.length >= WRITE_MIN && (
          <button type="button" className="mm-link" onClick={() => setText(' ')}>
            想自己写？直接写正文
          </button>
        )}
      </section>

      <Photos c={c} onChange={onChange} />

      {confirmDelete ? (
        <div className="mm-card mm-confirm-box" role="alert">
          <p>删掉「{c.title}」这一章？口述、正文和照片都会删掉。</p>
          <div className="mm-row">
            <Button kind="ghost" onClick={() => setConfirmDelete(false)}>
              不删了
            </Button>
            <Button kind="danger" loading={busy === 'delete'} onClick={() => void remove()}>
              确认删掉这一章
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" className="mm-danger" onClick={() => setConfirmDelete(true)}>
          <Trash2 size={16} />
          删掉这一章
        </button>
      )}
    </>
  );
}

interface PickedFromShared {
  bookId: number;
  photo: SharedPhotoItem;
  caption: string;
  storyTexts: string[];
}

function Photos({ c, onChange }: { c: ChapterT; onChange: (c: ChapterT) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [album, setAlbum] = useState(false);
  const full = c.photo_list.length >= PHOTOS_MAX;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy('传照片…');
    try {
      const shrunk = await shrinkPhoto(file);
      const up = await uploadPhoto(shrunk.blob, (p) => setBusy(`传照片 ${p}%`));
      URL.revokeObjectURL(shrunk.url);
      setBusy('排进书里…');
      onChange(await addPhoto(c.id, { file_id: up.id }));
    } catch (e) {
      toast(e instanceof ApiError || e instanceof Error ? e.message : '照片没传上去', 'err');
    } finally {
      setBusy('');
    }
  };

  const pickPersonal = async (photo: AlbumPhoto) => {
    setAlbum(false);
    setBusy('排进书里…');
    try {
      onChange(await addPhoto(c.id, { album_photo_id: photo.id }));
      toast('已从本户相册选入照片');
    } catch (e) {
      toast(errText(e), 'err');
    } finally {
      setBusy('');
    }
  };

  const pickShared = async ({ bookId, photo, caption, storyTexts }: PickedFromShared) => {
    setAlbum(false);
    setBusy('正在关联共享相册老照片…');
    try {
      let next: ChapterT;
      try {
        next = await addPhoto(c.id, { album_photo_id: photo.id, caption });
      } catch (err) {
        if (!(err instanceof ApiError) || err.status !== 404) throw err;
        // 跨户家人照片在后端未开通直引时，前端直接内存拉取授权原图入章，免去手机下载再重传
        const blob = await fetchSharedPhotoBlob(bookId, photo.id, true);
        const file = new File([blob], `shared-${photo.id}.jpg`, { type: blob.type || 'image/jpeg' });
        const shrunk = await shrinkPhoto(file);
        const up = await uploadPhoto(shrunk.blob, () => undefined);
        URL.revokeObjectURL(shrunk.url);
        next = await addPhoto(c.id, { file_id: up.id, caption });
      }
      if (storyTexts.length > 0) {
        setBusy('正在带入照片原声故事…');
        next = await addNote(c.id, storyTexts.join('\n'));
      }
      onChange(next);
      toast(storyTexts.length > 0 ? '老照片与原声故事已一并选入本章' : '已从家庭共享相册选入老照片');
    } catch (e) {
      toast(errText(e), 'err');
    } finally {
      setBusy('');
    }
  };

  return (
    <section className="mm-card">
      <h2 className="mm-card-title">
        ③ 配老照片{' '}
        <small>
          {c.photo_list.length}/{PHOTOS_MAX}
        </small>
      </h2>
      {c.photo_list.length > 0 && (
        <div className="mm-photos">
          {c.photo_list.map((p) => (
            <PhotoTile key={p.id} p={p} onChange={onChange} />
          ))}
        </div>
      )}
      {!full && (
        <div className="mm-row">
          <Button kind="ghost" loading={!!busy && !album} onClick={() => input.current?.click()}>
            <Camera size={18} />
            {busy || '拍照 / 手机里选'}
          </Button>
          <Button kind="ghost" disabled={!!busy} onClick={() => setAlbum(true)}>
            <Images size={18} />
            从家庭相册选
          </Button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          void upload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {album && <AlbumSheet onClose={() => setAlbum(false)} onPickPersonal={pickPersonal} onPickShared={pickShared} />}
    </section>
  );
}

function PhotoTile({ p, onChange }: { p: ChapterT['photo_list'][number]; onChange: (c: ChapterT) => void }) {
  const toast = useToast();
  const [caption, setCaption] = useState(p.caption);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const save = async () => {
    if (caption.trim() === p.caption) return;
    try {
      onChange(await editCaption(p.id, caption.trim()));
    } catch (e) {
      toast(errText(e), 'err');
    }
  };
  const src = retry > 0 ? `${p.thumb}${p.thumb.includes('?') ? '&' : '?'}retry=${retry}` : p.thumb;
  return (
    <figure className="mm-photo">
      {failed ? (
        <button
          type="button"
          className="mm-img-retry"
          onClick={() => {
            setFailed(false);
            setRetry((r) => r + 1);
          }}
        >
          <RotateCcw size={14} /> 点此重试
        </button>
      ) : (
        <img src={src} alt={p.caption} onError={() => setFailed(true)} />
      )}
      <button
        type="button"
        className="mm-photo-del"
        aria-label="删掉这张"
        onClick={async () => {
          try {
            onChange(await deletePhoto(p.id));
          } catch (e) {
            toast(errText(e), 'err');
          }
        }}
      >
        <X size={14} />
      </button>
      <input
        value={caption}
        maxLength={200}
        placeholder="写句说明"
        onChange={(e) => setCaption(e.target.value)}
        onBlur={save}
      />
    </figure>
  );
}

function SharedThumb({ bookId, photoId, onSelect }: { bookId: number; photoId: number; onSelect?: () => void }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry restarts fetch
  useEffect(() => {
    const ctrl = new AbortController();
    let obj = '';
    setUrl('');
    setFailed(false);
    fetchSharedPhotoBlob(bookId, photoId, false, ctrl.signal)
      .then((b) => {
        if (ctrl.signal.aborted) return;
        obj = URL.createObjectURL(b);
        setUrl(obj);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setFailed(true);
      });
    return () => {
      ctrl.abort();
      if (obj) URL.revokeObjectURL(obj);
    };
  }, [bookId, photoId, retry]);

  if (failed) {
    return (
      <button type="button" className="mm-shared-retry" onClick={() => setRetry((r) => r + 1)}>
        <RotateCcw size={14} /> 点此重试
      </button>
    );
  }
  const inner = url ? <img src={url} alt="共享相册照片" /> : <span className="mm-shared-wait">加载…</span>;
  return onSelect ? (
    <button type="button" className="mm-shared-pick" onClick={onSelect}>
      {inner}
    </button>
  ) : (
    inner
  );
}

function SharedStoryAudioPreview({ bookId, photoId, storyId }: { bookId: number; photoId: number; storyId: number }) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url],
  );

  const load = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const blob = await fetchSharedStoryAudioBlob(bookId, photoId, storyId);
      setUrl(URL.createObjectURL(blob));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  if (url && !failed) {
    // biome-ignore lint/a11y/useMediaCaption: transcript is rendered right above audio player
    return <audio controls preload="metadata" src={url} onError={() => setFailed(true)} />;
  }
  return (
    <Button kind="ghost" loading={busy} onClick={() => void load()}>
      {failed ? <RotateCcw size={15} /> : <Play size={15} />}
      {failed ? '原声加载失败 · 点此重试' : '试听这段原声'}
    </Button>
  );
}

function AlbumSheet({
  onClose,
  onPickPersonal,
  onPickShared,
}: {
  onClose: () => void;
  onPickPersonal: (p: AlbumPhoto) => void;
  onPickShared: (picked: PickedFromShared) => void;
}) {
  const [tab, setTab] = useState<'personal' | 'shared'>('shared');
  const [page, reloadPersonal, errorPersonal] = useLoad(() => getAlbumPhotos(null), []);
  const [books, reloadBooks, errorBooks] = useLoad(getSharedBooks, []);
  const [selectedBookId, setSelectedBookId] = useState<number | null>(null);
  const activeBookId = selectedBookId ?? books?.[0]?.id ?? null;
  const [sharedBook, reloadSharedBook, errorSharedBook] = useLoad(
    () => (activeBookId ? getSharedBook(activeBookId) : Promise.resolve(null)),
    [activeBookId],
  );

  const [selectedPhoto, setSelectedPhoto] = useState<SharedPhotoItem | null>(null);
  const [captionDraft, setCaptionDraft] = useState('');
  const [stories, setStories] = useState<SharedStoryItem[] | null>(null);
  const [withStories, setWithStories] = useState(true);

  const [more, setMore] = useState<AlbumPhoto[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const next = cursor === undefined ? page?.next_cursor : cursor;
  const personalItems = [...(page?.items ?? []), ...more];

  const loadMore = async () => {
    if (!next) return;
    const r = await getAlbumPhotos(next);
    setMore((m) => [...m, ...r.items]);
    setCursor(r.next_cursor);
  };

  const openSharedPhoto = (photo: SharedPhotoItem) => {
    if (!activeBookId) return;
    setSelectedPhoto(photo);
    const defaultCap = [photo.year || photo.taken_at?.slice(0, 4), photo.place, photo.people, photo.caption]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 200);
    setCaptionDraft(defaultCap);
    setStories(null);
    setWithStories(true);
    void getSharedStories(activeBookId, photo.id)
      .then((list) => setStories(list.filter((s) => s.confirmed)))
      .catch(() => setStories([]));
  };

  return createPortal(
    <div className="mm-sheet-mask" role="dialog" aria-label="从家庭相册选老照片与原声">
      <button type="button" className="mm-sheet-scrim" aria-label="关闭" onClick={onClose} />
      <div className="mm-sheet">
        <div className="mm-sheet-head">
          <b>从家庭相册选老照片与原声</b>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="mm-sheet-tabs">
          <button
            type="button"
            aria-pressed={tab === 'shared'}
            onClick={() => {
              setTab('shared');
              setSelectedPhoto(null);
            }}
          >
            家庭共享相册（含原声）
          </button>
          <button
            type="button"
            aria-pressed={tab === 'personal'}
            onClick={() => {
              setTab('personal');
              setSelectedPhoto(null);
            }}
          >
            本户 AI 相册
          </button>
        </div>
        <div className="mm-sheet-body">
          {tab === 'personal' ? (
            errorPersonal ? (
              <ErrorState message={errorPersonal} onRetry={reloadPersonal} />
            ) : !page ? (
              <AlbumSkeleton />
            ) : personalItems.length === 0 ? (
              <p className="mm-sub center">本户相册还没有照片，可切换到「家庭共享相册」挑选</p>
            ) : (
              <>
                <div className="mm-album">
                  {personalItems.map((p) => (
                    <button key={p.id} type="button" onClick={() => onPickPersonal(p)}>
                      <img src={p.thumb} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
                {next && (
                  <div className="mm-row center">
                    <Button kind="ghost" onClick={loadMore}>
                      看更多
                    </Button>
                  </div>
                )}
              </>
            )
          ) : errorBooks ? (
            <ErrorState message={errorBooks} onRetry={reloadBooks} />
          ) : !books ? (
            <AlbumSkeleton />
          ) : books.length === 0 ? (
            <p className="mm-sub center">还没有加入家庭共享相册，可先切到「本户 AI 相册」选择</p>
          ) : selectedPhoto && activeBookId ? (
            <div className="mm-shared-detail">
              <div className="mm-shared-preview-row">
                <div className="mm-shared-preview-img">
                  <SharedThumb bookId={activeBookId} photoId={selectedPhoto.id} />
                </div>
                <div>
                  <strong>{selectedPhoto.uploader}上传的老照片</strong>
                  <small>免手机下载重传，直接选入《回忆录》当前章节</small>
                </div>
              </div>
              <label className="mm-shared-field">
                <span>配图说明（将排进书页图注）</span>
                <input
                  value={captionDraft}
                  maxLength={200}
                  placeholder="如：1985年汉阳公园全家福"
                  onChange={(e) => setCaptionDraft(e.target.value)}
                />
              </label>
              {stories === null ? (
                <Spinner />
              ) : stories.length > 0 ? (
                <div className="mm-shared-stories">
                  <div className="mm-shared-stories-head">
                    <Mic size={16} /> 发现 {stories.length} 段家人已确认的照片原声故事
                  </div>
                  {stories.map((st) => (
                    <div className="mm-shared-story-item" key={st.id}>
                      <b>{st.narrator}讲述：</b>
                      <p>{st.text}</p>
                      <SharedStoryAudioPreview bookId={activeBookId} photoId={selectedPhoto.id} storyId={st.id} />
                    </div>
                  ))}
                  <label className="mm-shared-check">
                    <input type="checkbox" checked={withStories} onChange={(e) => setWithStories(e.target.checked)} />
                    <span>同时把原声故事文字带进本章「① 讲一讲」口述记录，供 AI 整理成文</span>
                  </label>
                </div>
              ) : (
                <p className="mm-sub">这张照片暂未录制语音故事，将直接选入照片与图注。</p>
              )}
              <div className="mm-row">
                <Button kind="ghost" onClick={() => setSelectedPhoto(null)}>
                  换一张
                </Button>
                <Button
                  onClick={() =>
                    onPickShared({
                      bookId: activeBookId,
                      photo: selectedPhoto,
                      caption: captionDraft.trim(),
                      storyTexts:
                        withStories && stories?.length
                          ? stories.map((s) => `【照片原声故事 · ${s.narrator}】${s.text}`)
                          : [],
                    })
                  }
                >
                  选入本章
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="mm-book-chips">
                {books.map((b) => (
                  <button
                    key={b.id}
                    type="button"
                    aria-pressed={b.id === activeBookId}
                    onClick={() => setSelectedBookId(b.id)}
                  >
                    {b.title}
                  </button>
                ))}
              </div>
              {errorSharedBook ? (
                <ErrorState message={errorSharedBook} onRetry={reloadSharedBook} />
              ) : !sharedBook ? (
                <AlbumSkeleton />
              ) : sharedBook.photos.length === 0 ? (
                <p className="mm-sub center">《{sharedBook.title}》里还没有上传照片</p>
              ) : (
                <div className="mm-shared-grid">
                  {sharedBook.photos.map((p) => (
                    <div key={p.id}>
                      <SharedThumb bookId={sharedBook.id} photoId={p.id} onSelect={() => openSharedPhoto(p)} />
                      <small>{p.caption || `${p.uploader}上传`}</small>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
