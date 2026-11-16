import { Camera, ChevronDown, Images, Pencil, Sparkles, Trash2, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../../api/client';
import { uploadPhoto } from '../../../api/uploads';
import { Button, ErrorState, NavBar, Sk, Skeleton, SkText, shrinkPhoto, useLoad, useToast } from '../../../components';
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
  getAlbumPhotos,
  getChapter,
  sendVoice,
  writeChapter,
} from '../api';
import { Recorder } from './Recorder';

const PHOTOS_MAX = 6;
const WRITE_MIN = 20;

/** 一章：录音口述 / 打字 → AI 整理成第一人称正文 → 改正文 → 配老照片（现拍或从 AI 相册选）。 */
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

/** 一章还没回来：书名 + 章名，「① 讲一讲」卡（录音大圆钮、两行提示、打字入口、口述记录一行），「② 整理成文」卡（按钮 + 正文纸） */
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

/** AI 相册还没回来：四列方格照片 */
function AlbumSkeleton() {
  return (
    <Skeleton className="mm-album">
      {Array.from({ length: 16 }, (_, k) => (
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

  const write = async () => {
    if (c.text && !window.confirm('重新整理会覆盖现在的正文，确定吗？')) return;
    const next = await run('write', () => writeChapter(c.id), '整理好了，看看哪里要改');
    if (next) setText(next.text);
  };

  const remove = async () => {
    if (!window.confirm(`删掉「${c.title}」这一章？口述、正文和照片都会删掉`)) return;
    try {
      await deleteChapter(c.id);
      nav(`${BASE}/book/${c.book_id}`, { replace: true });
    } catch (e) {
      toast(errText(e), 'err');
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
        <Button
          kind={c.text ? 'ghost' : 'primary'}
          block
          loading={busy === 'write'}
          disabled={c.raw.length < WRITE_MIN}
          onClick={write}
        >
          <Sparkles size={18} />
          {busy === 'write' ? 'AI 正在整理…' : c.text ? '按口述重新整理' : 'AI 整理成文'}
        </Button>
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

      <button type="button" className="mm-danger" onClick={remove}>
        <Trash2 size={16} />
        删掉这一章
      </button>
    </>
  );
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
            <Images size={18} />从 AI 相册选
          </Button>
        </div>
      )}
      <input
        ref={input}
        type="file"
        accept="image/*"
        hidden
        onChange={(e) => {
          upload(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      {album && (
        <AlbumSheet
          onClose={() => setAlbum(false)}
          onPick={async (photo) => {
            setAlbum(false);
            setBusy('排进书里…');
            try {
              onChange(await addPhoto(c.id, { album_photo_id: photo.id }));
            } catch (e) {
              toast(errText(e), 'err');
            } finally {
              setBusy('');
            }
          }}
        />
      )}
    </section>
  );
}

function PhotoTile({ p, onChange }: { p: ChapterT['photo_list'][number]; onChange: (c: ChapterT) => void }) {
  const toast = useToast();
  const [caption, setCaption] = useState(p.caption);
  const save = async () => {
    if (caption.trim() === p.caption) return;
    try {
      onChange(await editCaption(p.id, caption.trim()));
    } catch (e) {
      toast(errText(e), 'err');
    }
  };
  return (
    <figure className="mm-photo">
      <img src={p.thumb} alt={p.caption} />
      <button
        type="button"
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
        maxLength={40}
        placeholder="写句说明"
        onChange={(e) => setCaption(e.target.value)}
        onBlur={save}
      />
    </figure>
  );
}

function AlbumSheet({ onClose, onPick }: { onClose: () => void; onPick: (p: AlbumPhoto) => void }) {
  const [page, reload, error] = useLoad(() => getAlbumPhotos(null));
  const [more, setMore] = useState<AlbumPhoto[]>([]);
  const [cursor, setCursor] = useState<string | null | undefined>(undefined);
  const next = cursor === undefined ? page?.next_cursor : cursor;
  const items = [...(page?.items ?? []), ...more];
  const loadMore = async () => {
    if (!next) return;
    const r = await getAlbumPhotos(next);
    setMore((m) => [...m, ...r.items]);
    setCursor(r.next_cursor);
  };
  return createPortal(
    <div className="mm-sheet-mask" role="dialog" aria-label="从 AI 相册选">
      <button type="button" className="mm-sheet-scrim" aria-label="关闭" onClick={onClose} />
      <div className="mm-sheet">
        <div className="mm-sheet-head">
          <b>从 AI 相册选一张</b>
          <button type="button" aria-label="关闭" onClick={onClose}>
            <X size={20} />
          </button>
        </div>
        <div className="mm-sheet-body">
          {error ? (
            <ErrorState message={error} onRetry={reload} />
          ) : !page ? (
            <AlbumSkeleton />
          ) : items.length === 0 ? (
            <p className="mm-sub center">相册里还没有照片，可以先到「相册」里传老照片</p>
          ) : (
            <>
              <div className="mm-album">
                {items.map((p) => (
                  <button key={p.id} type="button" onClick={() => onPick(p)}>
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
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
