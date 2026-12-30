import {
  Camera,
  ChevronDown,
  Images,
  Keyboard,
  Mic,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { uploadPhoto } from '../../../api/uploads';
import {
  AppleChipGroup,
  Button,
  ErrorState,
  IosSheet,
  IosSwitch,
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
import { MemoirHeader, useMemoirDir } from './MemoirUi';
import { Recorder } from './Recorder';
import { bookChanged } from './sync';

const PHOTOS_MAX = 6;
const WRITE_MIN = 20;

/** 一章：录音口述 / 打字 → AI 整理成第一人称正文 → 改正文 → 配老照片（现拍、本户 AI 相册或家庭共享相册含原声故事）。 */
export default function Chapter() {
  const { id = '' } = useParams();
  const [loaded, reload, error] = useLoad(() => getChapter(id), [id]);
  const [data, setData] = useState<ChapterT>();
  const c = data?.id === Number(id) ? data : loaded?.id === Number(id) ? loaded : undefined;
  const dir = useMemoirDir();
  return (
    <div className="r-page mm-page">
      <MemoirHeader title={c?.title || '编辑章节'} fallback={c ? `${BASE}/book/${c.book_id}` : BASE} />
      <div className={`r-scroll mm-scroll mm-chapter-scroll ${dir}`}>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !c ? (
          <ChapterSkeleton />
        ) : (
          <Body
            key={c.id}
            c={c}
            onChange={(next) => {
              setData(next);
              bookChanged(next.book_id);
            }}
          />
        )}
      </div>
    </div>
  );
}

function ChapterSkeleton() {
  return (
    <Skeleton>
      <div className="mm-chapter-head">
        <Sk w="48%" h={14} />
        <Sk w="58%" h={26} style={{ marginTop: 10 }} />
      </div>
      <Sk w="100%" h={44} r={14} />
      <div className="mm-rec">
        <Sk w={80} h={80} r="50%" />
        <Sk w={130} h={18} r={6} style={{ marginTop: 10 }} />
        <Sk w="75%" h={14} r={5} />
      </div>
      <SkText widths={['88%', '92%', '32%']} size={16} gap={13} />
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
  const [recording, setRecording] = useState(false);
  const [panel, setPanel] = useState<'voice' | 'text' | 'photos'>(c.text ? 'text' : 'voice');
  const [photoBusy, setPhotoBusy] = useState(false);
  const locked = Boolean(busy) || recording || photoBusy;
  const [manual, setManual] = useState(false);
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
    if (locked) return null;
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
    if (next) {
      setText(next.text);
      setManual(false);
      setPanel('text');
    }
  };

  const saveText = async () => {
    const next = await run('text', () => editChapter(c.id, { text }), '保存好了');
    if (next) {
      setManual(false);
      setText(next.text);
    }
  };
  const remove = async () => {
    setBusy('delete');
    try {
      await deleteChapter(c.id);
      bookChanged(c.book_id);
      nav(`${BASE}/book/${c.book_id}`, { replace: true });
    } catch (e) {
      toast(errText(e), 'err');
      setBusy('');
    }
  };

  const canWrite = Array.from(c.raw.trim()).length >= WRITE_MIN;
  const draftOpen = rawDraft !== null || Boolean(note.trim());
  const writeAction = confirmRewrite ? (
    <div className="mm-confirm-box" role="alert">
      <p>重新整理会覆盖当前正文，确定继续吗？</p>
      <div className="mm-row">
        <Button kind="ghost" onClick={() => setConfirmRewrite(false)}>
          保留正文
        </Button>
        <Button loading={busy === 'write'} disabled={locked || dirty || draftOpen} onClick={() => void doWrite()}>
          确认重新整理
        </Button>
      </div>
    </div>
  ) : (
    <Button
      block
      kind={c.text ? 'ghost' : 'primary'}
      loading={busy === 'write'}
      disabled={!canWrite || locked || dirty || draftOpen}
      onClick={() => {
        if (c.text) setConfirmRewrite(true);
        else void doWrite();
      }}
    >
      <Sparkles size={17} />
      {busy === 'write' ? '正在整理…' : c.text ? '按口述重新整理' : 'AI 整理成文'}
    </Button>
  );

  return (
    <>
      <div className="mm-chapter-head">
        <small>《{c.book_title}》</small>
        <h2>
          {c.title}
          <button
            className="mm-icon"
            type="button"
            aria-label="改章节名"
            disabled={locked}
            onClick={() => setTitle(c.title)}
          >
            <Pencil size={16} />
          </button>
        </h2>
      </div>
      {title !== null && (
        <IosSheet
          className="mm-sheet"
          title="编辑章节"
          busy={locked}
          onClose={() => {
            setTitle(null);
            setConfirmDelete(false);
          }}
        >
          <div className="mm-form">
            <label>
              <span>章节名</span>
              <input value={title} maxLength={20} onChange={(e) => setTitle(e.target.value)} />
            </label>
            {confirmDelete ? (
              <div className="mm-confirm-box" role="alert">
                <p>删除「{c.title}」？本章口述、正文和照片都将删除，无法恢复。</p>
                <div className="mm-row">
                  <Button kind="ghost" disabled={locked} onClick={() => setConfirmDelete(false)}>
                    不删了
                  </Button>
                  <Button kind="danger" loading={busy === 'delete'} onClick={() => void remove()}>
                    确认删除
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <Button
                  block
                  loading={busy === 'title'}
                  disabled={locked || !title.trim()}
                  onClick={async () =>
                    (await run('title', () => editChapter(c.id, { title: title.trim() }))) && setTitle(null)
                  }
                >
                  保存
                </Button>
                <button type="button" className="mm-danger" disabled={locked} onClick={() => setConfirmDelete(true)}>
                  <Trash2 size={16} />
                  删掉这一章
                </button>
              </>
            )}
          </div>
        </IosSheet>
      )}
      <AppleChipGroup
        value={panel}
        ariaLabel="章节内容"
        className="mm-tabs"
        variant="track"
        fullWidth
        options={[
          { value: 'voice', label: '口述' },
          { value: 'text', label: dirty ? '正文 ·' : '正文' },
          { value: 'photos', label: '配图', badge: c.photo_list.length || undefined },
        ]}
        onChange={(next) => {
          if (locked) return toast(recording ? '请先结束录音' : '操作还在进行，请稍等');
          setPanel(next);
          setConfirmRewrite(false);
        }}
      />
      {panel === 'voice' && (
        <section className="mm-panel mm-panel-voice mm-in" aria-label="口述">
          <div className="mm-voice-main">
            <Recorder
              busy={busy === 'voice'}
              disabled={locked || rawDraft !== null}
              onActive={setRecording}
              onDone={onVoice}
            />
            {typing ? (
              <div className="mm-note">
                <textarea
                  rows={4}
                  value={note}
                  aria-label="打字记录"
                  disabled={locked}
                  maxLength={2000}
                  placeholder="比如，小时候我家门口有一棵树……"
                  onChange={(e) => setNote(e.target.value)}
                />
                <div className="mm-row">
                  <Button kind="ghost" onClick={() => setTyping(false)}>
                    收起
                  </Button>
                  <Button
                    loading={busy === 'note'}
                    disabled={locked || !note.trim() || rawDraft !== null}
                    onClick={async () => {
                      if (await run('note', () => addNote(c.id, note.trim()), '记下了')) {
                        setNote('');
                        setTyping(false);
                        setShowRaw(true);
                      }
                    }}
                  >
                    记下这段
                  </Button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                className="mm-link mm-type"
                disabled={locked || rawDraft !== null}
                onClick={() => setTyping(true)}
              >
                <Keyboard size={18} />
                {note ? '继续打字' : '打字记一段'}
              </button>
            )}
          </div>
          <div className="mm-panel-foot">
            {c.raw && (
              <div className="mm-raw">
                <button
                  type="button"
                  className="mm-raw-toggle"
                  aria-expanded={showRaw}
                  onClick={() => setShowRaw((s) => !s)}
                >
                  口述记录 · {Array.from(c.raw).length} 字
                  <ChevronDown size={17} className={showRaw ? 'up' : ''} />
                </button>
                {showRaw &&
                  (rawDraft === null ? (
                    <>
                      <p>{c.raw}</p>
                      <button
                        type="button"
                        className="mm-link"
                        disabled={locked || Boolean(note.trim())}
                        onClick={() => setRawDraft(c.raw)}
                      >
                        修改记录
                      </button>
                    </>
                  ) : (
                    <div className="mm-note">
                      <textarea
                        rows={7}
                        aria-label="修改口述"
                        disabled={locked}
                        value={rawDraft}
                        onChange={(e) => setRawDraft(e.target.value)}
                      />
                      <div className="mm-row">
                        <Button kind="ghost" disabled={locked} onClick={() => setRawDraft(null)}>
                          取消
                        </Button>
                        <Button
                          loading={busy === 'raw'}
                          disabled={locked}
                          onClick={async () =>
                            (await run('raw', () => editChapter(c.id, { raw: rawDraft }), '改好了')) &&
                            setRawDraft(null)
                          }
                        >
                          保存
                        </Button>
                      </div>
                    </div>
                  ))}
              </div>
            )}
            {canWrite ? writeAction : <p className="mm-sub center">记满 {WRITE_MIN} 字后，可以用 AI 整理成文</p>}
            {canWrite && dirty && <p className="mm-sub center">请先保存或撤销正文修改。</p>}
            {draftOpen && <p className="mm-sub center">有未保存的口述，请先保存或取消修改。</p>}
          </div>
        </section>
      )}

      {panel === 'text' && (
        <section className="mm-panel mm-panel-text mm-in" aria-label="正文">
          {c.text || dirty || manual ? (
            <>
              <div className="mm-text-head">
                <span className="mm-text-label">章节正文</span>
                <span className="mm-word-count">
                  {Array.from(text).length} 字{dirty && ' · 未保存'}
                </span>
              </div>
              <textarea
                className="mm-text"
                aria-label="章节正文"
                placeholder="从这里写下第一段往事……"
                disabled={locked}
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
              {(c.ai_footer || dirty || manual || canWrite) && (
                <div className="mm-panel-foot">
                  {c.ai_footer && <p className="mm-ai">{c.ai_footer}</p>}
                  {dirty || manual ? (
                    <div className="mm-row">
                      <Button
                        kind="ghost"
                        disabled={locked}
                        onClick={() => {
                          setText(c.text);
                          setManual(false);
                        }}
                      >
                        不改了
                      </Button>
                      <Button
                        loading={busy === 'text'}
                        disabled={locked || !dirty || (!c.text && !text.trim())}
                        onClick={saveText}
                      >
                        保存正文
                      </Button>
                    </div>
                  ) : (
                    canWrite && writeAction
                  )}
                  {canWrite && draftOpen && <p className="mm-sub center">请先处理未保存的口述，再整理正文。</p>}
                </div>
              )}
            </>
          ) : (
            <div className="mm-blank">
              <Pencil size={28} strokeWidth={1.5} />
              <h3>这一章，等你落笔</h3>
              {canWrite ? (
                writeAction
              ) : (
                <Button block onClick={() => setPanel('voice')}>
                  先讲一段往事
                </Button>
              )}
              <button type="button" className="mm-link" disabled={locked} onClick={() => setManual(true)}>
                自己写正文
              </button>
            </div>
          )}
        </section>
      )}
      <div className="mm-panel-slot" hidden={panel !== 'photos'}>
        <Photos c={c} onChange={onChange} onBusy={setPhotoBusy} allowStory={!draftOpen} />
      </div>
    </>
  );
}

// 回忆录可下载、送印。能浏览家人的共享相册，不代表能将照片复制进书里。
function canUsePhoto(photo: SharedPhotoItem) {
  return photo.mine || ('allow_publish' in photo && photo.allow_publish === true);
}

interface PickedFromShared {
  bookId: number;
  photo: SharedPhotoItem;
  caption: string;
  storyTexts: string[];
}

function Photos({
  c,
  onChange,
  onBusy,
  allowStory,
}: {
  c: ChapterT;
  onChange: (c: ChapterT) => void;
  onBusy: (busy: boolean) => void;
  allowStory: boolean;
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState('');
  const [album, setAlbum] = useState(false);
  const full = c.photo_list.length >= PHOTOS_MAX;
  useEffect(() => {
    onBusy(Boolean(busy));
  }, [busy, onBusy]);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setBusy('传照片…');
    try {
      const shrunk = await shrinkPhoto(file);
      const up = await uploadPhoto(shrunk.blob, (p) => setBusy(`传照片 ${p}%`)).finally(() =>
        URL.revokeObjectURL(shrunk.url),
      );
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
    if (!canUsePhoto(photo)) return toast('请先取得照片上传者的授权', 'err');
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
        const up = await uploadPhoto(shrunk.blob, () => undefined).finally(() => URL.revokeObjectURL(shrunk.url));
        next = await addPhoto(c.id, { file_id: up.id, caption });
      }
      if (storyTexts.length > 0) {
        // 即使后续写入口述失败，照片也已经入章，及时更新避免重复插入。
        onChange(next);
        setBusy('正在带入照片原声故事…');
        try {
          next = await addNote(c.id, storyTexts.join('\n'));
        } catch (e) {
          return toast(`照片已添加，故事未写入：${errText(e)}`, 'err');
        }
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
    <section className="mm-panel mm-panel-photos mm-in">
      <div className="mm-card-title">
        <h2>本章照片</h2>
        <small>
          {c.photo_list.length}/{PHOTOS_MAX}
        </small>
      </div>
      <div className="mm-photos">
        {c.photo_list.map((p) => (
          <PhotoTile key={p.id} p={p} onChange={onChange} />
        ))}
        {!full && (
          <button type="button" className="mm-photo-add" disabled={!!busy} onClick={() => input.current?.click()}>
            <span className="mm-photo-add-box">
              <Plus size={26} strokeWidth={1.8} />
              <span>添加照片</span>
            </span>
          </button>
        )}
      </div>
      {!full && (
        <div className="mm-panel-foot">
          <div className="mm-row">
            <Button kind="ghost" loading={!!busy && !album} onClick={() => input.current?.click()}>
              <Camera size={18} />
              {busy || '拍照或上传'}
            </Button>
            <Button kind="ghost" disabled={!!busy} onClick={() => setAlbum(true)}>
              <Images size={18} />
              家庭相册
            </Button>
          </div>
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
      {album && (
        <AlbumSheet
          allowStory={allowStory}
          onClose={() => setAlbum(false)}
          onPickPersonal={pickPersonal}
          onPickShared={pickShared}
        />
      )}
    </section>
  );
}

function PhotoTile({ p, onChange }: { p: ChapterT['photo_list'][number]; onChange: (c: ChapterT) => void }) {
  const toast = useToast();
  const [caption, setCaption] = useState(p.caption);
  const [removing, setRemoving] = useState(false);
  const [deleting, setDeleting] = useState(false);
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
      <button type="button" className="mm-photo-del" aria-label="删掉这张" onClick={() => setRemoving(true)}>
        <X size={14} />
      </button>
      {removing && (
        <IosSheet title="移除这张照片？" className="mm-sheet" busy={deleting} onClose={() => setRemoving(false)}>
          <p>只从本章移除，不影响相册中的原图。</p>
          <div className="mm-row">
            <Button kind="ghost" disabled={deleting} onClick={() => setRemoving(false)}>
              保留
            </Button>
            <Button
              kind="danger"
              loading={deleting}
              onClick={async () => {
                setDeleting(true);
                try {
                  onChange(await deletePhoto(p.id));
                } catch (e) {
                  toast(errText(e), 'err');
                  setDeleting(false);
                }
              }}
            >
              确认移除
            </Button>
          </div>
        </IosSheet>
      )}
      <input
        aria-label="照片说明"
        value={caption}
        maxLength={40}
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
    <button type="button" aria-label="选择共享照片" className="mm-shared-pick" onClick={onSelect}>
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
  allowStory,
  onClose,
  onPickPersonal,
  onPickShared,
}: {
  allowStory: boolean;
  onClose: () => void;
  onPickPersonal: (p: AlbumPhoto) => void;
  onPickShared: (picked: PickedFromShared) => void;
}) {
  const toast = useToast();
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
  const [withStories, setWithStories] = useState(false);
  const storyRequest = useRef(0);
  const [storyFailure, setStoryFailure] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const [more, setMore] = useState<AlbumPhoto[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const next = cursor === undefined ? page?.next_cursor : cursor;
  const personalItems = [...(page?.items ?? []), ...more];

  const loadMore = async () => {
    if (!next || loadingMore) return;
    setLoadingMore(true);
    try {
      const r = await getAlbumPhotos(next);
      setMore((m) => [...m, ...r.items]);
      setCursor(r.next_cursor);
    } catch (e) {
      toast(errText(e), 'err');
    } finally {
      setLoadingMore(false);
    }
  };

  const openSharedPhoto = (photo: SharedPhotoItem) => {
    if (!activeBookId || !canUsePhoto(photo)) return;
    setSelectedPhoto(photo);
    const defaultCap = [photo.year || photo.taken_at?.slice(0, 4), photo.place, photo.people, photo.caption]
      .filter(Boolean)
      .join(' · ')
      .slice(0, 40);
    setCaptionDraft(defaultCap);
    setStories(null);
    setWithStories(false);
    setStoryFailure(false);
    const request = ++storyRequest.current;
    void getSharedStories(activeBookId, photo.id)
      .then((list) => {
        if (request === storyRequest.current) setStories(list.filter((s) => s.confirmed && s.allow_publish));
      })
      .catch(() => {
        if (request !== storyRequest.current) return;
        setStoryFailure(true);
        setStories([]);
      });
  };

  return (
    <IosSheet className="mm-sheet" title="挑选老照片" onClose={onClose}>
      <AppleChipGroup
        value={tab}
        ariaLabel="切换选图相册"
        className="mm-sheet-seg"
        variant="track"
        fullWidth
        options={[
          { value: 'shared', label: '家庭共享相册' },
          { value: 'personal', label: '本户 AI 相册' },
        ]}
        onChange={(next) => {
          setTab(next);
          setSelectedPhoto(null);
        }}
      />
      <div className="mm-sheet-content">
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
                  <button key={p.id} type="button" aria-label="选入本户照片" onClick={() => onPickPersonal(p)}>
                    <img src={p.thumb} alt="" loading="lazy" />
                  </button>
                ))}
              </div>
              {next && (
                <div className="mm-row center">
                  <Button kind="ghost" loading={loadingMore} onClick={loadMore}>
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
                <small>选入后，同户家人可在这一章看到照片。</small>
              </div>
            </div>
            <label className="mm-shared-field">
              <span>照片说明 · 最多 40 字</span>
              <input
                value={captionDraft}
                maxLength={40}
                placeholder="如：1985年汉阳公园全家福"
                onChange={(e) => setCaptionDraft(e.target.value)}
              />
            </label>
            {stories === null ? (
              <Spinner />
            ) : stories.length > 0 ? (
              <div className="mm-shared-stories">
                <div className="mm-shared-stories-head">
                  <Mic size={16} /> {stories.length} 段已授权的原声故事
                </div>
                {stories.map((st) => (
                  <div className="mm-shared-story-item" key={st.id}>
                    <b>{st.narrator}讲述：</b>
                    <p>{st.text}</p>
                    <SharedStoryAudioPreview bookId={activeBookId} photoId={selectedPhoto.id} storyId={st.id} />
                  </div>
                ))}
                <div className="mm-shared-switch">
                  {allowStory ? (
                    <IosSwitch
                      checked={withStories}
                      label="同步带入原声故事文字"
                      sub="把文字加入本章的口述记录"
                      onChange={setWithStories}
                    />
                  ) : (
                    <p className="mm-sub">先保存本章口述，再带入原声故事。</p>
                  )}
                </div>
              </div>
            ) : (
              <p className="mm-sub">
                {storyFailure ? '故事读取失败，请重新选图或只添加照片。' : '暂无已授权的原声故事。'}
              </p>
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
                      allowStory && withStories && stories?.length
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
            <div style={{ marginBottom: 10 }}>
              <AppleChipGroup
                options={books.map((b) => ({ value: String(b.id), label: b.title }))}
                value={activeBookId ? String(activeBookId) : ''}
                onChange={(v) => setSelectedBookId(Number(v))}
                ariaLabel="选择家庭共享相册"
                variant="chips"
                layout="scroll"
              />
            </div>
            {errorSharedBook ? (
              <ErrorState message={errorSharedBook} onRetry={reloadSharedBook} />
            ) : !sharedBook || sharedBook.id !== activeBookId ? (
              <AlbumSkeleton />
            ) : sharedBook.photos.length === 0 ? (
              <p className="mm-sub center">《{sharedBook.title}》里还没有上传照片</p>
            ) : (
              <div className="mm-shared-grid">
                {sharedBook.photos.map((p) => (
                  <div key={p.id}>
                    <SharedThumb
                      bookId={sharedBook.id}
                      photoId={p.id}
                      onSelect={canUsePhoto(p) ? () => openSharedPhoto(p) : undefined}
                    />
                    <small>{canUsePhoto(p) ? p.caption || `${p.uploader}上传` : '仅可浏览 · 尚未授权入书'}</small>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </IosSheet>
  );
}
