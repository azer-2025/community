import {
  Archive,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  ImagePlus,
  Images,
  Plus,
  RotateCcw,
  Search,
  UserRoundPlus,
  UsersRound,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, tokenStore } from '../../../api/client';
import {
  AppleChipGroup,
  Button,
  ErrorState,
  IosSelectSheet,
  IosSwitch,
  Sk,
  Skeleton,
  useLoad,
  useToast,
} from '../../../components';
import { uploadPhoto } from '../api';
import { Sheet } from '../sheet';
import CampaignCard, { type Campaign } from './CampaignCard';
import { copyText, OfflinePackSheet } from './OfflinePackSheet';
import PhotoStories, { StoryAudio } from './PhotoStories';
import { AlbumGlassMenu, AlbumHeader, type AlbumMenuItem } from './PotluckUi';
import './collections-apple.css';

const BASE = '/s/album/collections';
const API = '/api/album/collections';
const RECENT = 'hys-album-recent';
const PENDING_INVITE_KEY = 'hys-album-pending-invite';

type Summary = { id: number; title: string; owner: boolean };
type Notes = { year: number | null; place: string; people: string; caption: string };
type Photo = Notes & {
  id: number;
  uploader: string;
  mine: boolean;
  taken_at: string | null;
  uploaded_at: string;
  allow_publish: boolean;
};
type Memory = { title: string; items: { photo_id: number; caption: string }[]; groups?: number[][] };
type Preview = Memory & {
  stories: Record<string, { photo_id: number; text: string }>;
  blocked: number[];
  preview_hash: string;
};
type Book = Summary & {
  photos: Photo[];
  members: Record<string, string>;
  memory: Memory | null;
  sharing: boolean;
  campaign: Campaign | null;
};
type SearchResult = { ids: number[]; start: string | null; end: string | null; people: string[]; scenes: string[] };

export function AlbumCollections() {
  const [books, reload, error] = useLoad(() => api<Summary[]>(API), []);
  const [title, setTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const toast = useToast();
  const recent = localStorage.getItem(RECENT);
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    setBusy(true);
    try {
      const book = await api<Summary>(API, { method: 'POST', json: { title } });
      navigate(`${BASE}/${book.id}`);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="r-page pa-page">
      <AlbumHeader title="家庭共享相册" />
      <div className="r-scroll album-books">
        <section className="r-card album-book-hero">
          <span className="album-book-icon">
            <Images size={24} />
          </span>
          <h1>家庭共享相册</h1>
          <p>跨户家人经 48 小时邀请授权后即可共同传图、录原声故事与编排节日回忆册。</p>
          <Button onClick={() => setCreating(true)}>
            <Plus size={18} /> 新建相册
          </Button>
        </section>
        {creating && (
          <Sheet title="新建相册" busy={busy} onClose={() => setCreating(false)}>
            <form className="album-book-box album-book-form" onSubmit={create}>
              <label>
                相册名称
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={60}
                  required
                  placeholder="爸妈的老照片"
                />
              </label>
              <Button type="submit" loading={busy}>
                创建相册
              </Button>
            </form>
          </Sheet>
        )}
        {error && <ErrorState message={error} onRetry={reload} />}
        {!books && !error && (
          <Skeleton>
            {[0, 1, 2].map((i) => (
              <div className="r-card album-book-list-row" key={i}>
                <Sk w={44} h={44} r={12} />
                <span>
                  <Sk w={132} h={17} r={5} />
                  <Sk w={76} h={14} r={4} style={{ marginTop: 6 }} />
                </span>
                <Sk w={18} h={18} r={4} />
              </div>
            ))}
          </Skeleton>
        )}
        {books && !books.length && (
          <div className="r-card album-book-empty">
            <span className="album-book-icon">
              <Images size={24} />
            </span>
            <strong>还没有家庭共享相册</strong>
            <p>点上方「新建相册」建一本，再把 48 小时邀请链接发给住在不同户的父母或子女即可一起看。</p>
          </div>
        )}
        {books
          ?.slice()
          .sort((a, b) => Number(String(b.id) === recent) - Number(String(a.id) === recent))
          .map((book) => {
            const isRecent = String(book.id) === recent;
            return (
              <Link
                className={`r-card album-book-list-row${isRecent ? ' recent' : ''}`}
                to={`${BASE}/${book.id}`}
                key={book.id}
              >
                <span className="album-book-icon">
                  <Images size={20} />
                </span>
                <span>
                  <strong>{book.title}</strong>
                  <small>{isRecent ? '最近看过 · 置顶' : book.owner ? '我创建的' : '家人邀请加入'}</small>
                </span>
                <ChevronRight size={18} />
              </Link>
            );
          })}
      </div>
    </div>
  );
}

function readPendingInvite(): { token: string; event: string } | null {
  try {
    const raw = sessionStorage.getItem(PENDING_INVITE_KEY);
    return raw ? (JSON.parse(raw) as { token: string; event: string }) : null;
  } catch {
    return null;
  }
}

export function AlbumInvitation() {
  const navigate = useNavigate();
  const loc = useLocation();
  const [params] = useSearchParams();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  const hashToken = new URLSearchParams(loc.hash.slice(1)).get('invite') || params.get('invite') || '';
  const queryEvent = params.get('event') || '';
  const saved = readPendingInvite();
  const token = hashToken || saved?.token || '';
  const event = queryEvent || saved?.event || '';

  useEffect(() => {
    if (hashToken) {
      sessionStorage.setItem(PENDING_INVITE_KEY, JSON.stringify({ token: hashToken, event: queryEvent }));
    }
  }, [hashToken, queryEvent]);

  const returnUrl = `/s/album/collections/join${event ? `?event=${encodeURIComponent(event)}` : ''}${
    token ? `#invite=${encodeURIComponent(token)}` : ''
  }`;
  const nextQuery = `?next=${encodeURIComponent(returnUrl)}`;

  const join = async () => {
    if (!token) return;
    setBusy(true);
    try {
      const book = await api<Summary>(`${API}/join`, { method: 'POST', json: { token } });
      sessionStorage.removeItem(PENDING_INVITE_KEY);
      toast(`已加入《${book.title}》`);
      navigate(`${BASE}/${book.id}${event ? `?event=${encodeURIComponent(event)}` : ''}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="r-page pa-page">
      <AlbumHeader title="相册上传邀请" />
      <div className="r-scroll album-books">
        <div className="r-card album-book-hero">
          <span className="album-book-icon">
            <UserRoundPlus size={23} />
          </span>
          <h1>加入家庭共享相册</h1>
          {!token ? (
            <>
              <p>未检测到有效邀请码，邀请链接可能被截断或已超过 48 小时，请让家人重新发送邀请链接。</p>
              <Link className="r-btn ghost" to={BASE}>
                返回共享相册首页
              </Link>
            </>
          ) : tokenStore.get() ? (
            <>
              <p>确认使用当前已绑定居民手机号加入家庭相册？加入后可共同查看大图、录故事与上传照片。</p>
              <Button loading={busy} onClick={join}>
                接受邀请并进入相册
              </Button>
            </>
          ) : (
            <>
              <p>请使用收到邀请的手机号登录或绑定房屋；完成后将自动回到本页继续加入相册（邀请 48 小时内有效）。</p>
              <div className="album-book-actions album-invite-auth">
                <Link className="r-btn" to={`/demo/account/login${nextQuery}`}>
                  已绑房家人登录并加入
                </Link>
                <Link className="r-btn ghost" to={`/demo/account/${nextQuery}`}>
                  未绑房先去绑房（完成后自动回跳）
                </Link>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function AlbumImage({ book, photo, full = false }: { book: number; photo: number; full?: boolean }) {
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the retry counter restarts the same request
  useEffect(() => {
    const request = new AbortController();
    let objectUrl = '';
    setUrl('');
    setFailed(false);
    fetch(`${API}/${book}/photos/${photo}/image?full=${full}`, {
      headers: { Authorization: `Bearer ${tokenStore.get()}` },
      signal: request.signal,
    })
      .then((response) => {
        if (!response.ok) throw new Error('照片不可用');
        return response.blob();
      })
      .then((blob) => {
        if (request.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (!request.signal.aborted) setFailed(true);
      });
    return () => {
      request.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [book, photo, full, retry]);
  if (failed)
    return (
      <button type="button" className="album-img-retry" onClick={() => setRetry(retry + 1)}>
        <RotateCcw size={15} /> 点此重试
      </button>
    );
  return url ? <img src={url} alt="家庭照片" /> : <span className="album-img-loading">加载中…</span>;
}

async function requestAddToBook(
  book: number,
  photo: number,
  allowPublish: boolean,
  allowDuplicate: boolean,
  campaignId?: string,
): Promise<'added' | 'duplicate'> {
  try {
    await api(`${API}/${book}/photos`, {
      method: 'POST',
      json: { photo_id: photo, allow_publish: allowPublish, allow_duplicate: allowDuplicate, campaign_id: campaignId },
    });
    return 'added';
  } catch (e) {
    if (!allowDuplicate && (e as Error).message === '相册里已经有相同的照片') {
      return 'duplicate';
    }
    throw e;
  }
}

export function AddExistingPhoto({ photo, onAdded }: { photo: number; onAdded?: () => void }) {
  const [books, , error] = useLoad(() => api<Summary[]>(API), []);
  const [selected, setSelected] = useState('');
  const [allowPublish, setAllowPublish] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmDup, setConfirmDup] = useState(false);
  const toast = useToast();

  const submit = async (forceDuplicate: boolean) => {
    if (!selected) return;
    setBusy(true);
    try {
      const outcome = await requestAddToBook(Number(selected), photo, allowPublish, forceDuplicate);
      if (outcome === 'duplicate') {
        setConfirmDup(true);
        return;
      }
      setConfirmDup(false);
      toast('照片已加入家庭共享相册');
      onAdded?.();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  if (error) return <p className="album-sheet-err">{error}</p>;
  if (!books?.length)
    return (
      <div className="album-book-box">
        <p className="album-sheet-p">还没有家庭共享相册，先建一本即可把这张照片分享给家人。</p>
        <Link className="r-btn" to={BASE}>
          创建家庭共享相册
        </Link>
      </div>
    );
  return (
    <div className="album-book-box">
      <div className="album-field-stack">
        <span className="album-field-label">加入家庭相册</span>
        <IosSelectSheet
          title="选择目标家庭相册"
          placeholder="选择目标家庭相册"
          ariaLabel="加入家庭相册"
          value={selected}
          options={books.map((book) => ({ value: String(book.id), label: book.title }))}
          onChange={(val) => {
            setSelected(val);
            setConfirmDup(false);
          }}
        />
      </div>
      <div className="album-switch-card">
        <IosSwitch
          checked={allowPublish}
          label="允许对外分享此照片"
          sub="相册创建者生成外链回忆册时可展示"
          onChange={setAllowPublish}
        />
      </div>
      {confirmDup ? (
        <div className="album-story-inline-confirm" role="alert">
          <small>这本相册里已经有内容相同的照片，仍要重复放入吗？</small>
          <div className="album-row">
            <Button kind="ghost" disabled={busy} onClick={() => setConfirmDup(false)}>
              不重复加了
            </Button>
            <Button loading={busy} onClick={() => void submit(true)}>
              仍要加入
            </Button>
          </div>
        </div>
      ) : (
        <Button loading={busy} disabled={!selected} onClick={() => void submit(false)}>
          加入选定相册
        </Button>
      )}
    </div>
  );
}

function PhotoNotes({ photo, save }: { photo: Photo; save: (notes: Notes) => void }) {
  return (
    <form
      className="album-book-box"
      onSubmit={(event) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        const year = String(fields.get('year'));
        save({
          year: year ? Number(year) : null,
          place: String(fields.get('place')),
          people: String(fields.get('people')),
          caption: String(fields.get('caption')),
        });
      }}
    >
      <label>
        年份
        <input
          name="year"
          type="number"
          min={1800}
          max={2100}
          defaultValue={photo.year ?? photo.taken_at?.slice(0, 4)}
        />
      </label>
      <label>
        地点
        <input name="place" maxLength={80} placeholder="如：汉阳公园" defaultValue={photo.place} />
      </label>
      <label>
        人物
        <input name="people" maxLength={80} placeholder="如：爸妈、姐姐" defaultValue={photo.people} />
      </label>
      <label>
        照片说明
        <textarea name="caption" maxLength={200} placeholder="写下这张照片背后的纪念" defaultValue={photo.caption} />
      </label>
      <Button type="submit">保存说明</Button>
    </form>
  );
}

function MemoryEditor({
  book,
  initial,
  onCancel,
  save,
}: {
  book: Book;
  initial: Memory;
  onCancel: () => void;
  save: (memory: Memory) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const update = (index: number, move: number) => {
    const items = [...draft.items];
    if (!move) items.splice(index, 1);
    else [items[index], items[index + move]] = [items[index + move], items[index]];
    setDraft({ ...draft, items });
  };
  const remaining = book.photos.filter((p) => !draft.items.some((item) => item.photo_id === p.id));
  return (
    <form
      className="album-book-box album-book-form"
      onSubmit={(e) => {
        e.preventDefault();
        save(draft);
      }}
    >
      <label>
        回忆册标题
        <input
          value={draft.title}
          required
          maxLength={60}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      </label>
      {draft.items.map((item, index) => {
        const meta = book.photos.find((p) => p.id === item.photo_id);
        const autoMeta = [meta?.year || meta?.taken_at?.slice(0, 4), meta?.place, meta?.people]
          .filter(Boolean)
          .join(' · ');
        return (
          <div className="album-book-box album-memory-item" key={item.photo_id}>
            <div className="album-memory-item-head">
              <strong>
                第 {index + 1} / {draft.items.length} 张
              </strong>
              {meta && (
                <small>
                  {meta.uploader}上传{!meta.mine && !meta.allow_publish ? ' · 仅相册内可见' : ''}
                </small>
              )}
            </div>
            <AlbumImage book={book.id} photo={item.photo_id} />
            {(() => {
              const group = draft.groups?.find((ids) => ids.includes(item.photo_id));
              const options = remaining.filter((photo) => group?.includes(photo.id));
              if (!options.length) return null;
              return (
                <div className="album-similar-panel">
                  <small>还有 {options.length} 张相似照片，可左右对比后换用或同时保留：</small>
                  {options.map((photo) => (
                    <div className="album-book-alternates" key={photo.id}>
                      <div className="album-alt-col current">
                        <span className="album-alt-tag">当前选片</span>
                        <AlbumImage book={book.id} photo={item.photo_id} />
                      </div>
                      <div className="album-alt-col">
                        <span className="album-alt-tag candidate">{photo.uploader}上传</span>
                        <AlbumImage book={book.id} photo={photo.id} />
                        <div className="album-alt-btns">
                          <Button
                            kind="ghost"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                items: draft.items.map((entry, n) =>
                                  n === index ? { photo_id: photo.id, caption: photo.caption || entry.caption } : entry,
                                ),
                              })
                            }
                          >
                            换用这张
                          </Button>
                          <Button
                            kind="ghost"
                            onClick={() =>
                              setDraft({
                                ...draft,
                                items: [...draft.items, { photo_id: photo.id, caption: photo.caption }],
                              })
                            }
                          >
                            也保留
                          </Button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
            <label>
              第 {index + 1} 张照片的说明
              <input
                value={item.caption}
                maxLength={200}
                placeholder="写一句这张照片的故事说明"
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    items: draft.items.map((photo) =>
                      photo.photo_id === item.photo_id ? { ...photo, caption: e.target.value } : photo,
                    ),
                  })
                }
              />
            </label>
            {autoMeta && item.caption !== autoMeta && (
              <button
                type="button"
                className="album-caption-fill"
                onClick={() =>
                  setDraft({
                    ...draft,
                    items: draft.items.map((photo) =>
                      photo.photo_id === item.photo_id ? { ...photo, caption: autoMeta } : photo,
                    ),
                  })
                }
              >
                用照片信息填入：{autoMeta}
              </button>
            )}
            <div className="album-row">
              <Button kind="ghost" disabled={!index} onClick={() => update(index, -1)}>
                上移
              </Button>
              <Button kind="ghost" disabled={index === draft.items.length - 1} onClick={() => update(index, 1)}>
                下移
              </Button>
              <Button kind="ghost" onClick={() => update(index, 0)}>
                移出
              </Button>
            </div>
          </div>
        );
      })}
      {!!remaining.length && (
        <div className="album-field-stack">
          <span className="album-field-label">补选相册内其他照片</span>
          <IosSelectSheet
            title="选择一张加入回忆册"
            placeholder="选择一张加入回忆册"
            ariaLabel="补选相册内其他照片"
            value=""
            options={remaining.map((p) => ({
              value: String(p.id),
              label: p.caption || `${p.uploader}上传 · 照片 ${p.id}`,
            }))}
            onChange={(val) => {
              const photo = remaining.find((p) => p.id === Number(val));
              if (photo)
                setDraft({ ...draft, items: [...draft.items, { photo_id: photo.id, caption: photo.caption }] });
            }}
          />
        </div>
      )}
      <div className="album-row">
        <Button kind="ghost" onClick={onCancel}>
          取消编辑
        </Button>
        <Button type="submit" disabled={!draft.items.length}>
          保存回忆册
        </Button>
      </div>
    </form>
  );
}

function CollectionSearch({ book, filter }: { book: number; filter: (ids: number[] | null) => void }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const search = async (body: object) => {
    setBusy(true);
    try {
      const found = await api<SearchResult>(`${API}/${book}/search`, { method: 'POST', json: body });
      setResult(found);
      filter(found.ids);
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="ac-search-wrap">
      <form
        className="ac-search-pill"
        onSubmit={(event) => {
          event.preventDefault();
          if (query.trim()) void search({ query: query.trim() });
        }}
      >
        <Search size={16} strokeWidth={2.2} aria-hidden />
        <input
          type="search"
          aria-label="搜这本相册"
          value={query}
          maxLength={100}
          placeholder="搜索照片（如：去年春节、蛋糕）"
          onChange={(e) => {
            const next = e.target.value;
            setQuery(next);
            if (!next.trim() && result) {
              setResult(null);
              filter(null);
            }
          }}
        />
        {(query || result) && (
          <button
            type="button"
            className="ac-search-clear"
            aria-label="清空搜索"
            disabled={busy}
            onClick={() => {
              setQuery('');
              setResult(null);
              filter(null);
            }}
          >
            <X size={13} strokeWidth={2.6} />
          </button>
        )}
      </form>
      {result && (
        <form
          key={JSON.stringify(result)}
          className="r-card album-book-box"
          onSubmit={(event) => {
            event.preventDefault();
            const fields = new FormData(event.currentTarget);
            const list = (key: string) =>
              String(fields.get(key))
                .split(/[、，,]/)
                .map((value) => value.trim())
                .filter(Boolean);
            void search({
              use_filters: true,
              start: fields.get('start') || null,
              end: fields.get('end') || null,
              people: list('people'),
              scenes: list('scenes'),
            });
          }}
        >
          <small>找到 {result.ids.length} 张，可手动调整识别出的时间、人物和场景条件。</small>
          <label>
            开始日期
            <input name="start" type="date" defaultValue={result.start ?? ''} />
          </label>
          <label>
            结束日期
            <input name="end" type="date" defaultValue={result.end ?? ''} />
          </label>
          <label>
            人物（用顿号分隔）
            <input name="people" defaultValue={result.people.join('、')} />
          </label>
          <label>
            场景（用顿号分隔）
            <input name="scenes" defaultValue={result.scenes.join('、')} />
          </label>
          <div className="album-row">
            <Button type="submit" disabled={busy}>
              应用条件
            </Button>
            <Button
              kind="ghost"
              disabled={busy}
              onClick={() => {
                setResult(null);
                filter(null);
              }}
            >
              清除筛选
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function AlbumCollectionPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const requestedEvent = params.get('event');
  const path = `${API}/${id}`;
  const [book, reload, error] = useLoad(() => api<Book>(path), [id]);
  const [busy, setBusy] = useState(false);
  const [phone, setPhone] = useState('');
  const [panel, setPanel] = useState<'upload' | 'invite' | null>(null);
  const [campaignUpload, setCampaignUpload] = useState<string>();
  const [pendingDupIds, setPendingDupIds] = useState<number[]>([]);
  const [activeContributor, setActiveContributor] = useState<string | null>(null);
  const [contribution, setContribution] = useState<number[] | null>(null);
  const [revokingMember, setRevokingMember] = useState<{ id: string; name: string } | null>(null);
  const [removingPhoto, setRemovingPhoto] = useState<Photo | null>(null);
  const [revokingShare, setRevokingShare] = useState(false);
  const [offlinePackOpen, setOfflinePackOpen] = useState(false);
  const openedEvent = useRef<string | null>(null);
  const memorySection = useRef<HTMLElement>(null);
  const photosSection = useRef<HTMLElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [inviteLink, setInviteLink] = useState('');
  const [shareLink, setShareLink] = useState('');
  const [shareExpires, setShareExpires] = useState('');
  const [includeAudio, setIncludeAudio] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const previewSection = useRef<HTMLDivElement>(null);
  const [allowPublish, setAllowPublish] = useState(false);
  const [view, setView] = useState<number | null>(null);
  const [draft, setDraft] = useState<Memory | null>(null);
  const [matches, setMatches] = useState<number[] | null>(null);
  const [recentOnly, setRecentOnly] = useState(false);
  const detail = useRef<HTMLElement>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const toast = useToast();

  useEffect(() => {
    if (book) localStorage.setItem(RECENT, String(book.id));
  }, [book]);
  useEffect(() => {
    if (!book || !requestedEvent || openedEvent.current === requestedEvent) return;
    openedEvent.current = requestedEvent;
    if (book.campaign?.open && book.campaign.id === requestedEvent) {
      setCampaignUpload(requestedEvent);
      setPanel('upload');
    }
  }, [book, requestedEvent]);
  useEffect(() => {
    if (preview) previewSection.current?.scrollIntoView({ block: 'start' });
  }, [preview]);

  const run = async (action: () => Promise<unknown>, refresh = true) => {
    setBusy(true);
    try {
      await action();
      if (refresh) reload();
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };

  const recentPhotos = (book?.photos ?? [])
    .filter((p) => !p.mine)
    .sort((a, b) => b.uploaded_at.localeCompare(a.uploaded_at))
    .slice(0, 12);
  const visible = (recentOnly ? recentPhotos : (book?.photos ?? [])).filter(
    (p) => (!matches || matches.includes(p.id)) && (!contribution || contribution.includes(p.id)),
  );
  const idx = visible.findIndex((p) => p.id === view);
  const current = visible[idx];
  useEffect(() => {
    if (view !== null) detail.current?.scrollIntoView({ block: 'start' });
  }, [view]);

  const navigate = useNavigate();
  const [scrolled, setScrolled] = useState(false);
  const memberNames = Object.values(book?.members ?? {});
  const coverPhoto = book?.photos[0];
  const moreMenu: AlbumMenuItem[] = [
    ...(book?.owner
      ? [
          {
            key: 'invite',
            label: '邀请家人与成员管理',
            icon: <UserRoundPlus size={16} />,
            onClick: () => setPanel('invite'),
          },
        ]
      : []),
    {
      key: 'memory',
      label: '节日回忆册',
      icon: <BookOpen size={16} />,
      onClick: () => memorySection.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    },
    ...(book?.photos.length
      ? [
          {
            key: 'pack',
            label: '离线打包下载',
            icon: <Archive size={16} />,
            onClick: () => setOfflinePackOpen(true),
          },
        ]
      : []),
    {
      key: 'all',
      label: '全部共享相册',
      icon: <Images size={16} />,
      dividerBefore: true,
      onClick: () => navigate(BASE),
    },
  ];

  return (
    <div className="r-page pa-page ac-page">
      <header className={`ac-topbar${scrolled ? ' is-scrolled' : ''}`}>
        <div className="ac-topbar-l">
          <button type="button" className="ac-glass-circle" aria-label="返回" onClick={() => navigate(-1)}>
            <ChevronLeft size={20} strokeWidth={2.2} />
          </button>
        </div>
        <h2 className="ac-topbar-title">{book?.title ?? '共享相册'}</h2>
        <div className="ac-topbar-r">{book && <AlbumGlassMenu items={moreMenu} ariaLabel="相册更多操作" />}</div>
      </header>

      <div className="r-scroll ac-scroll" onScroll={(e) => setScrolled(e.currentTarget.scrollTop > 120)}>
        {error && (
          <div style={{ padding: '80px 16px 0' }}>
            <ErrorState message={error} onRetry={reload} />
          </div>
        )}
        {!book && !error && (
          <div style={{ padding: '78px 16px 0' }}>
            <Skeleton>
              <div
                style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, marginBottom: 24 }}
              >
                <Sk w={88} h={88} r={24} />
                <Sk w={180} h={24} r={8} />
                <Sk w={120} h={14} r={6} />
              </div>
              <div className="ac-grid">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Sk key={i} w="100%" h={118} r={12} />
                ))}
              </div>
            </Skeleton>
          </div>
        )}
        {book && (
          <>
            {/* Apple Photos iOS 26 沉浸式柔焦封面 Hero */}
            <section className="ac-hero">
              <div className="ac-hero-bg" aria-hidden="true">
                {coverPhoto ? (
                  <AlbumImage book={book.id} photo={coverPhoto.id} />
                ) : (
                  <div className="ac-hero-fallback-bg" />
                )}
              </div>
              <div className="ac-hero-cover" aria-hidden="true">
                {coverPhoto ? (
                  <AlbumImage book={book.id} photo={coverPhoto.id} />
                ) : (
                  <Images size={32} strokeWidth={1.7} />
                )}
              </div>
              <h1 className="ac-hero-title">{book.title}</h1>
              <div className="ac-hero-meta">
                {memberNames.length > 0 && (
                  <span className="ac-avatars" aria-hidden="true">
                    {memberNames.slice(0, 4).map((name, i) => (
                      <span key={`${name}-${i}`} className="ac-avatar-dot">
                        {name.slice(0, 1)}
                      </span>
                    ))}
                  </span>
                )}
                <span>
                  {book.photos.length} 张照片 · {memberNames.length + 1} 位成员
                </span>
              </div>
              <div className="ac-hero-acts">
                <button
                  type="button"
                  className="ac-pill-btn is-primary"
                  onClick={() => {
                    setCampaignUpload(undefined);
                    setPendingDupIds([]);
                    setPanel('upload');
                  }}
                >
                  <ImagePlus size={16} strokeWidth={2.2} />
                  上传照片
                </button>
                {book.owner && (
                  <button type="button" className="ac-pill-btn" onClick={() => setPanel('invite')}>
                    <UserRoundPlus size={16} strokeWidth={2.1} />
                    邀请家人
                  </button>
                )}
              </div>
            </section>
            {requestedEvent && (!book.campaign?.open || book.campaign.id !== requestedEvent) && (
              <p className="r-card album-book-box" style={{ margin: '0 16px 12px' }}>
                这次征集已结束或链接已过期。
              </p>
            )}
            <CampaignCard
              campaign={book.campaign}
              owner={book.owner}
              path={path}
              activeContributor={activeContributor}
              reload={reload}
              upload={(eventId) => {
                setCampaignUpload(eventId);
                setPendingDupIds([]);
                setPanel('upload');
              }}
              filter={(name, ids) => {
                setView(null);
                setRecentOnly(false);
                setMatches(null);
                setActiveContributor(name);
                setContribution(ids);
                if (ids) photosSection.current?.scrollIntoView({ block: 'start' });
              }}
              suggest={(eventId) => {
                void run(async () => {
                  const suggested = await api<Memory>(
                    `${path}/memory/suggest?campaign_id=${encodeURIComponent(eventId)}`,
                  );
                  setPreview(null);
                  setDraft(suggested);
                  memorySection.current?.scrollIntoView({ block: 'start' });
                }, false);
              }}
            />
            {panel === 'upload' && (
              <Sheet
                title={campaignUpload ? `参加「${book.campaign?.title ?? '照片征集'}」` : '上传照片'}
                busy={busy}
                onClose={() => {
                  setPanel(null);
                  setPendingDupIds([]);
                }}
              >
                <div className="album-book-box album-book-form">
                  <p className="album-sheet-p">一次最多选择 20 张照片。</p>
                  <div className="album-switch-card">
                    <IosSwitch
                      checked={allowPublish}
                      label="允许对外分享本次照片"
                      sub="相册创建者生成外链回忆册时可展示"
                      onChange={setAllowPublish}
                    />
                  </div>
                  <input
                    ref={uploadInput}
                    hidden
                    aria-label="选择照片"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    onChange={(event) => {
                      const files = Array.from(event.target.files ?? []);
                      event.target.value = '';
                      if (files.length > 20) {
                        toast('一次最多选 20 张照片', 'err');
                        return;
                      }
                      void run(async () => {
                        let added = 0;
                        const dups: number[] = [];
                        for (const file of files) {
                          try {
                            const photo = await uploadPhoto(file, () => undefined);
                            const outcome = await requestAddToBook(
                              book.id,
                              photo.id,
                              allowPublish,
                              false,
                              campaignUpload,
                            );
                            if (outcome === 'added') added += 1;
                            else dups.push(photo.id);
                          } catch (e) {
                            toast(`${file.name}：${(e as Error).message}`, 'err');
                          }
                        }
                        if (added) toast(`已加入 ${added} 张照片`);
                        setPendingDupIds(dups);
                        if (added === files.length && !dups.length) setPanel(null);
                      });
                    }}
                  />
                  {pendingDupIds.length > 0 && (
                    <div className="album-story-inline-confirm" role="alert">
                      <small>发现 {pendingDupIds.length} 张相册里已有的相同照片，仍要重复放入吗？</small>
                      <div className="album-row">
                        <Button
                          kind="ghost"
                          disabled={busy}
                          onClick={() => {
                            setPendingDupIds([]);
                            setPanel(null);
                          }}
                        >
                          跳过重复
                        </Button>
                        <Button
                          loading={busy}
                          onClick={() =>
                            void run(async () => {
                              for (const pid of pendingDupIds) {
                                await requestAddToBook(book.id, pid, allowPublish, true, campaignUpload);
                              }
                              toast(`已加入 ${pendingDupIds.length} 张照片`);
                              setPendingDupIds([]);
                              setPanel(null);
                            })
                          }
                        >
                          仍要加入
                        </Button>
                      </div>
                    </div>
                  )}
                  {busy && <small role="status">正在处理，请稍候</small>}
                  <Button loading={busy} onClick={() => uploadInput.current?.click()}>
                    <ImagePlus size={18} /> 从手机选照片
                  </Button>
                </div>
              </Sheet>
            )}
            {book.owner && panel === 'invite' && (
              <Sheet title="邀请家人" busy={busy} onClose={() => setPanel(null)}>
                <div className="album-book-box album-book-form">
                  <form
                    className="album-book-box album-book-form"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        const reply = await api<{ token: string }>(`${path}/invite`, {
                          method: 'POST',
                          json: { phone },
                        });
                        const url = new URL(
                          `${import.meta.env.BASE_URL}s/album/collections/join${book.campaign?.open ? `?event=${book.campaign.id}` : ''}#invite=${reply.token}`,
                          location.origin,
                        ).href;
                        setInviteLink(url);
                        if (await copyText(url)) toast('48 小时邀请链接已生成并复制');
                      }, false);
                    }}
                  >
                    <label>
                      受邀人手机号
                      <input
                        type="tel"
                        inputMode="numeric"
                        autoComplete="tel-national"
                        placeholder="请输入 11 位手机号"
                        pattern="1[0-9]{10}"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        required
                      />
                    </label>
                    <Button type="submit" loading={busy}>
                      生成邀请链接
                    </Button>
                    <small>住在不同户的家属须用受邀手机号核验加入，邀请链接 48 小时内有效。</small>
                  </form>
                  {inviteLink && (
                    <div className="album-link-box">
                      <label>
                        把链接发给受邀家人
                        <input readOnly value={inviteLink} onFocus={(e) => e.target.select()} />
                      </label>
                      <Button
                        kind="ghost"
                        onClick={async () => {
                          if (await copyText(inviteLink)) toast('邀请链接已复制');
                        }}
                      >
                        <Copy size={16} /> 复制邀请链接
                      </Button>
                    </div>
                  )}
                  {Object.entries(book.members).map(([memberId, name]) => (
                    <div className="album-book-member" key={memberId}>
                      <span>
                        <UsersRound size={17} /> {name}
                      </span>
                      <Button kind="ghost" onClick={() => setRevokingMember({ id: memberId, name })}>
                        撤回访问权
                      </Button>
                    </div>
                  ))}
                </div>
              </Sheet>
            )}
            {revokingMember && (
              <Sheet
                title={`撤回「${revokingMember.name}」的相册权限？`}
                busy={busy}
                onClose={() => setRevokingMember(null)}
              >
                <div className="album-book-box album-book-form">
                  <p className="album-sheet-p">撤回后对方将立即无法打开本相册或继续上传照片。</p>
                  <div className="album-row">
                    <Button kind="ghost" disabled={busy} onClick={() => setRevokingMember(null)}>
                      取消
                    </Button>
                    <Button
                      kind="danger"
                      loading={busy}
                      onClick={() =>
                        void run(async () => {
                          await api(`${path}/members/${revokingMember.id}`, { method: 'DELETE' });
                          setRevokingMember(null);
                          toast('已撤回该成员访问权');
                        })
                      }
                    >
                      确认撤回
                    </Button>
                  </div>
                </div>
              </Sheet>
            )}
            <section className="ac-photos-sec" aria-label="相册照片" ref={photosSection}>
              <div className="ac-seg-wrap">
                <AppleChipGroup
                  ariaLabel="照片筛选"
                  value={recentOnly ? 'recent' : 'all'}
                  variant="track"
                  fullWidth
                  options={[
                    { value: 'all', label: '全部照片', badge: book.photos.length },
                    { value: 'recent', label: '家人最近上传', badge: recentPhotos.length },
                  ]}
                  onChange={(next) => {
                    setRecentOnly(next === 'recent');
                    setView(null);
                  }}
                />
              </div>
              {!!book.photos.length && (
                <CollectionSearch
                  book={book.id}
                  filter={(ids) => {
                    setMatches(ids);
                    setView(null);
                  }}
                />
              )}
              {contribution && (
                <div className="album-active-filter" style={{ margin: '0 16px' }}>
                  <span>当前只看：{activeContributor ?? '选定贡献者'}上传的照片</span>
                  <Button
                    kind="ghost"
                    onClick={() => {
                      setActiveContributor(null);
                      setContribution(null);
                    }}
                  >
                    清除筛选
                  </Button>
                </div>
              )}
              {!book.photos.length ? (
                <div className="ac-empty">
                  <Images size={26} strokeWidth={1.7} style={{ color: '#8e8e93' }} />
                  <strong>还没有照片</strong>
                  <p>点上方「上传照片」，和家人一起看大图、录故事。</p>
                </div>
              ) : !visible.length ? (
                <div className="ac-empty">
                  <strong>{recentOnly ? '家人暂未上传新照片' : '没有匹配的照片'}</strong>
                  <p>{recentOnly ? '切回「全部照片」可查看本册全部内容' : '换个关键词试试'}</p>
                </div>
              ) : (
                <div className="ac-grid">
                  {visible.map((photo) => (
                    <button
                      key={photo.id}
                      type="button"
                      className={`ac-tile${view === photo.id ? ' is-on' : ''}`}
                      onClick={() => setView(photo.id)}
                      aria-label={photo.caption || `查看照片 ${photo.id}`}
                    >
                      <AlbumImage book={book.id} photo={photo.id} />
                      {photo.caption && <span className="ac-tile-tag">{photo.caption}</span>}
                    </button>
                  ))}
                </div>
              )}
            </section>
            {current && (
              <section
                className="r-card album-book-box"
                aria-label="照片详情"
                ref={detail}
                onTouchStart={(event) => {
                  const finger = event.touches[0];
                  swipe.current =
                    event.target instanceof HTMLImageElement && finger
                      ? { x: finger.clientX, y: finger.clientY }
                      : null;
                }}
                onTouchEnd={(event) => {
                  const start = swipe.current;
                  swipe.current = null;
                  const finger = event.changedTouches[0];
                  if (!start || !finger) return;
                  const dx = finger.clientX - start.x;
                  if (Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(finger.clientY - start.y)) return;
                  const next = visible[idx + (dx < 0 ? 1 : -1)];
                  if (next) setView(next.id);
                }}
              >
                <div className="album-row">
                  <Button kind="ghost" disabled={idx <= 0} onClick={() => setView(visible[idx - 1].id)}>
                    上一张
                  </Button>
                  <Button
                    kind="ghost"
                    disabled={idx >= visible.length - 1}
                    onClick={() => setView(visible[idx + 1].id)}
                  >
                    下一张
                  </Button>
                  <Button kind="ghost" onClick={() => setView(null)}>
                    关闭
                  </Button>
                </div>
                <AlbumImage key={current.id} book={book.id} photo={current.id} full />
                <p>
                  {[current.year || current.taken_at?.slice(0, 4), current.place, current.people, current.caption]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <small>
                  {current.uploader}上传 ·{' '}
                  {current.allow_publish || current.mine ? '可纳入对外回忆册' : '仅相册内家人可见'}
                </small>
                <PhotoStories
                  key={current.id}
                  book={book.id}
                  photo={current.id}
                  hints={{
                    year: current.year ?? current.taken_at?.slice(0, 4),
                    place: current.place,
                    people: current.people,
                  }}
                />
                {current.mine && (
                  <Link className="r-btn ghost" to={`/s/album/photo/${current.id}`}>
                    查看原图与老照片修复
                  </Link>
                )}
                {(book.owner || current.mine) && (
                  <>
                    <PhotoNotes
                      key={current.id}
                      photo={current}
                      save={(notes) =>
                        void run(async () => {
                          await api(`${path}/photos/${current.id}`, { method: 'PATCH', json: notes });
                          toast('照片说明已保存');
                        })
                      }
                    />
                    <Button kind="ghost" disabled={busy} onClick={() => setRemovingPhoto(current)}>
                      移出共享相册
                    </Button>
                  </>
                )}
              </section>
            )}
            {removingPhoto && (
              <Sheet title="从共享相册移出这张照片？" busy={busy} onClose={() => setRemovingPhoto(null)}>
                <div className="album-book-box album-book-form">
                  <p className="album-sheet-p">
                    移出后原照片仍保留在上传者的个人相册中；若已生成对外分享链接，该照片与关联外链也会立即失效。
                  </p>
                  <div className="album-row">
                    <Button kind="ghost" disabled={busy} onClick={() => setRemovingPhoto(null)}>
                      先保留
                    </Button>
                    <Button
                      kind="danger"
                      loading={busy}
                      onClick={() =>
                        void run(async () => {
                          await api(`${path}/photos/${removingPhoto.id}`, { method: 'DELETE' });
                          setRemovingPhoto(null);
                          setView(null);
                          setShareLink('');
                          toast('已从共享相册移出');
                        })
                      }
                    >
                      确认移出
                    </Button>
                  </div>
                </div>
              </Sheet>
            )}
            <section className="r-card album-book-box album-book-memory" ref={memorySection}>
              <div className="album-book-heading">
                <span className="album-book-icon">
                  <BookOpen size={20} />
                </span>
                <h2>共同回忆册</h2>
              </div>
              {!book.memory && !book.photos.length && <p>上传照片后，就可以挑选照片制作回忆册。</p>}
              {book.memory && (
                <p>
                  <strong>{book.memory.title}</strong> · 共 {book.memory.items.length} 张选片
                </p>
              )}
              {book.memory &&
                !draft &&
                book.memory.items
                  .filter((item) => book.photos.some((p) => p.id === item.photo_id))
                  .map((item) => (
                    <figure key={item.photo_id}>
                      <AlbumImage book={book.id} photo={item.photo_id} />
                      <figcaption>{item.caption || '（未填说明）'}</figcaption>
                    </figure>
                  ))}
              {book.memory && !draft && (
                <Button kind="ghost" onClick={() => setOfflinePackOpen(true)}>
                  <Archive size={18} /> 下载离线传家纪念包
                </Button>
              )}
              {book.owner && (
                <>
                  {!draft && (
                    <Button
                      kind="ghost"
                      disabled={busy || !book.photos.length}
                      onClick={() =>
                        run(async () => {
                          const initial = book.memory ?? (await api<Memory>(`${path}/memory/suggest`));
                          setPreview(null);
                          setDraft({
                            ...initial,
                            items: initial.items.filter((item) => book.photos.some((p) => p.id === item.photo_id)),
                          });
                        }, false)
                      }
                    >
                      {book.memory ? '编辑回忆册选片与顺序' : '生成回忆册草稿'}
                    </Button>
                  )}
                  {draft && (
                    <MemoryEditor
                      book={book}
                      initial={draft}
                      onCancel={() => setDraft(null)}
                      save={(memory) =>
                        void run(async () => {
                          await api(`${path}/memory`, { method: 'PUT', json: memory });
                          setDraft(null);
                          setPreview(null);
                          toast('回忆册已保存');
                        })
                      }
                    />
                  )}
                  {!draft && book.memory && (
                    <div className="album-switch-card">
                      <IosSwitch
                        checked={includeAudio}
                        label="分享时同时带上已授权的故事与原声"
                        sub="仅包含录音者已确认且开启「允许对外分享原声」的故事；默认关闭"
                        onChange={(next) => {
                          setIncludeAudio(next);
                          setPreview(null);
                        }}
                      />
                    </div>
                  )}
                  {!draft && book.memory && (
                    <Button
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          setPreview(
                            await api<Preview>(`${path}/share/preview`, {
                              method: 'POST',
                              json: { include_audio: includeAudio },
                            }),
                          );
                        }, false)
                      }
                    >
                      预览对外分享效果
                    </Button>
                  )}
                  {!draft && preview && (
                    <div className="album-book-box album-book-preview" ref={previewSection}>
                      <div className="album-preview-head">
                        <h2>发布预览（所见即外链实景）</h2>
                        <span>{includeAudio ? '含授权原声' : '仅图文'}</span>
                      </div>
                      <strong>{preview.title}</strong>
                      {preview.blocked.length > 0 && (
                        <p className="album-preview-blocked" role="status">
                          有 {preview.blocked.length}{' '}
                          张照片缺少上传者对外分享授权或已移除。请点「编辑回忆册选片与顺序」移出这些照片后再发布。
                        </p>
                      )}
                      {preview.items.map((item) => (
                        <figure key={item.photo_id}>
                          <AlbumImage book={book.id} photo={item.photo_id} />
                          <figcaption>{item.caption}</figcaption>
                          {Object.entries(preview.stories)
                            .filter(([, story]) => story.photo_id === item.photo_id)
                            .map(([storyId, story]) => (
                              <div className="album-story-card" key={storyId}>
                                <p>{story.text}</p>
                                <StoryAudio source={`${path}/photos/${item.photo_id}/stories/${storyId}/audio`} />
                              </div>
                            ))}
                        </figure>
                      ))}
                      <div className="album-book-actions">
                        <Button kind="ghost" onClick={() => setPreview(null)}>
                          关闭预览
                        </Button>
                        <Button
                          disabled={busy || !!preview.blocked.length || !preview.items.length}
                          onClick={() =>
                            run(async () => {
                              try {
                                const result = await api<{ path: string; expires_at?: string }>(`${path}/share`, {
                                  method: 'POST',
                                  json: { include_audio: includeAudio, preview_hash: preview.preview_hash },
                                });
                                const fullLink = location.origin + result.path;
                                setShareLink(fullLink);
                                setShareExpires(result.expires_at?.slice(0, 10) ?? '');
                                if (await copyText(fullLink)) toast('7 天分享链接已生成并复制');
                                else toast('7 天分享链接已生成');
                              } finally {
                                setPreview(null);
                              }
                            })
                          }
                        >
                          生成 7 天分享链接
                        </Button>
                      </div>
                    </div>
                  )}
                  {(book.sharing || shareLink) && (
                    <div className="album-share-status">
                      <div className="album-share-status-head">
                        <strong>对外分享开启中（7 天有效{shareExpires ? ` · 至 ${shareExpires}` : ''}）</strong>
                        <small>任一成员撤回授权或点下方「撤回分享」，外部链接与音频将立即失效。</small>
                      </div>
                      {shareLink && (
                        <>
                          <label>
                            7 天分享链接
                            <input readOnly value={shareLink} onFocus={(e) => e.target.select()} />
                          </label>
                          <div className="album-row">
                            <Button
                              kind="ghost"
                              onClick={async () => {
                                if (await copyText(shareLink)) toast('分享链接已复制');
                              }}
                            >
                              <Copy size={16} /> 复制链接
                            </Button>
                            <a className="r-btn ghost" href={shareLink} target="_blank" rel="noreferrer">
                              <ExternalLink size={16} /> 打开外链
                            </a>
                          </div>
                        </>
                      )}
                      {book.sharing && (
                        <Button kind="danger" disabled={busy} onClick={() => setRevokingShare(true)}>
                          撤回对外分享
                        </Button>
                      )}
                    </div>
                  )}
                </>
              )}
            </section>
            {revokingShare && (
              <Sheet title="撤回对外分享链接？" busy={busy} onClose={() => setRevokingShare(false)}>
                <div className="album-book-box album-book-form">
                  <p className="album-sheet-p">撤回后已发出的外部网页链接、照片与原声将立即停止访问（返回 404）。</p>
                  <div className="album-row">
                    <Button kind="ghost" disabled={busy} onClick={() => setRevokingShare(false)}>
                      先不撤回
                    </Button>
                    <Button
                      kind="danger"
                      loading={busy}
                      onClick={() =>
                        void run(async () => {
                          await api(`${path}/share`, { method: 'DELETE' });
                          setShareLink('');
                          setShareExpires('');
                          setRevokingShare(false);
                          toast('外链已撤回，外部访问与原声已立即断开');
                        })
                      }
                    >
                      确认撤回
                    </Button>
                  </div>
                </div>
              </Sheet>
            )}
            {offlinePackOpen && book.memory && (
              <OfflinePackSheet
                bookId={book.id}
                memoryTitle={book.memory.title}
                items={book.memory.items}
                photos={book.photos}
                onClose={() => setOfflinePackOpen(false)}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
