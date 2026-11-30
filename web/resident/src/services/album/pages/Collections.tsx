import { BookOpen, ChevronRight, ImagePlus, Images, Plus, Search, UserRoundPlus, UsersRound } from 'lucide-react';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, tokenStore } from '../../../api/client';
import { Button, ErrorState, NavBar, Sk, Skeleton, useLoad, useToast } from '../../../components';
import { uploadPhoto } from '../api';
import { Sheet } from '../sheet';
import CampaignCard, { type Campaign } from './CampaignCard';
import PhotoStories, { StoryAudio } from './PhotoStories';

const BASE = '/s/album/collections';
const API = '/api/album/collections';
const RECENT = 'hys-album-recent';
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
    <div className="r-page">
      <NavBar title="家庭共享相册" />
      <div className="r-scroll album-books">
        <section className="r-card album-book-hero">
          <span className="album-book-icon">
            <Images size={24} />
          </span>
          <h1>家庭共享相册</h1>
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
        {books
          ?.slice()
          .sort((a, b) => Number(String(b.id) === recent) - Number(String(a.id) === recent))
          .map((book) => (
            <Link className="r-card album-book-list-row" to={`${BASE}/${book.id}`} key={book.id}>
              <span className="album-book-icon">
                <Images size={20} />
              </span>
              <span>
                <strong>{book.title}</strong>
                <small>{String(book.id) === recent ? '最近看过' : book.owner ? '我创建的' : '家人邀请'}</small>
              </span>
              <ChevronRight size={18} />
            </Link>
          ))}
      </div>
    </div>
  );
}

export function AlbumInvitation() {
  const navigate = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const token = new URLSearchParams(location.hash.slice(1)).get('invite');
  const join = async () => {
    setBusy(true);
    try {
      const book = await api<Summary>(`${API}/join`, { method: 'POST', json: { token } });
      const event = new URLSearchParams(location.search).get('event');
      navigate(`${BASE}/${book.id}${event ? `?event=${encodeURIComponent(event)}` : ''}`, { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="r-page">
      <NavBar title="相册上传邀请" />
      <div className="r-scroll album-books">
        <div className="r-card album-book-hero">
          <span className="album-book-icon">
            <UserRoundPlus size={23} />
          </span>
          <h1>加入家庭相册</h1>
          <p>使用收到邀请的手机号绑定居民身份后，即可加入并上传照片。</p>
          {tokenStore.get() && token ? (
            <Button loading={busy} onClick={join}>
              接受邀请
            </Button>
          ) : (
            <Link to="/s/bind/">绑定居民身份后重新打开邀请链接</Link>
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
      <button type="button" onClick={() => setRetry(retry + 1)}>
        重试加载照片
      </button>
    );
  return url ? <img src={url} alt="家庭照片" /> : <span>加载照片…</span>;
}

export function AddExistingPhoto({ photo }: { photo: number }) {
  const [books, , error] = useLoad(() => api<Summary[]>(API), []);
  const [selected, setSelected] = useState('');
  const [allowPublish, setAllowPublish] = useState(false);
  const toast = useToast();
  const add = async () => {
    try {
      if (await addToBook(Number(selected), photo, allowPublish)) toast('照片已加入相册');
    } catch (e) {
      toast((e as Error).message, 'err');
    }
  };
  if (error) return <p>{error}</p>;
  if (!books?.length) return <Link to={BASE}>创建家庭共享相册</Link>;
  return (
    <div className="album-book-box">
      <label>
        加入家庭相册
        <select aria-label="加入家庭相册" value={selected} onChange={(e) => setSelected(e.target.value)}>
          <option value="">选择相册</option>
          {books.map((book) => (
            <option key={book.id} value={book.id}>
              {book.title}
            </option>
          ))}
        </select>
      </label>
      <label className="album-book-check">
        <input type="checkbox" checked={allowPublish} onChange={(e) => setAllowPublish(e.target.checked)} />
        允许相册创建者对外分享此照片
      </label>
      <Button kind="ghost" disabled={!selected} onClick={add}>
        加入选定相册
      </Button>
    </div>
  );
}

async function addToBook(book: number, photo: number, allowPublish: boolean, campaignId?: string) {
  const add = (allowDuplicate: boolean) =>
    api(`${API}/${book}/photos`, {
      method: 'POST',
      json: { photo_id: photo, allow_publish: allowPublish, allow_duplicate: allowDuplicate, campaign_id: campaignId },
    });
  try {
    await add(false);
  } catch (e) {
    if ((e as Error).message !== '相册里已经有相同的照片') throw e;
    if (!window.confirm('相册里已有相同照片，仍要添加吗？')) return false;
    await add(true);
  }
  return true;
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
        <input name="place" maxLength={80} defaultValue={photo.place} />
      </label>
      <label>
        人物
        <input name="people" maxLength={80} defaultValue={photo.people} />
      </label>
      <label>
        照片说明
        <textarea name="caption" maxLength={200} defaultValue={photo.caption} />
      </label>
      <Button type="submit">保存说明</Button>
    </form>
  );
}

function MemoryEditor({ book, initial, save }: { book: Book; initial: Memory; save: (memory: Memory) => void }) {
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
      {draft.items.map((item, index) => (
        <div className="album-book-box" key={item.photo_id}>
          <AlbumImage book={book.id} photo={item.photo_id} />
          {(() => {
            const group = draft.groups?.find((ids) => ids.includes(item.photo_id));
            const options = remaining.filter((photo) => group?.includes(photo.id));
            if (!options.length) return null;
            return (
              <div className="album-book-box album-book-form">
                <small>还有 {options.length} 张相似照片</small>
                <div className="album-book-alternates">
                  {options.map((photo) => (
                    <div key={photo.id}>
                      <AlbumImage book={book.id} photo={photo.id} />
                      <Button
                        kind="ghost"
                        onClick={() =>
                          setDraft({
                            ...draft,
                            items: draft.items.map((entry, n) =>
                              n === index ? { photo_id: photo.id, caption: photo.caption } : entry,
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
                  ))}
                </div>
              </div>
            );
          })()}
          <label>
            第 {index + 1} 张照片的说明
            <input
              value={item.caption}
              maxLength={200}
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
      ))}
      {!!remaining.length && (
        <label>
          补选照片
          <select
            value=""
            onChange={(event) => {
              const photo = remaining.find((p) => p.id === Number(event.target.value));
              if (photo)
                setDraft({ ...draft, items: [...draft.items, { photo_id: photo.id, caption: photo.caption }] });
            }}
          >
            <option value="">选择一张</option>
            {remaining.map((p) => (
              <option key={p.id} value={p.id}>
                {p.caption || `${p.uploader}上传 · 照片 ${p.id}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <Button type="submit" disabled={!draft.items.length}>
        保存回忆册
      </Button>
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
    <div className="album-book-search">
      <form
        className="album-search"
        onSubmit={(event) => {
          event.preventDefault();
          void search({ query: query.trim() });
        }}
      >
        <Search size={19} aria-hidden />
        <input
          type="search"
          aria-label="搜这本相册"
          value={query}
          maxLength={100}
          required
          placeholder="搜这本相册"
          onChange={(e) => setQuery(e.target.value)}
        />
        <button type="submit" disabled={busy}>
          {busy ? '搜索中' : '搜索'}
        </button>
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
          <small>找到 {result.ids.length} 张，可调整识别出的条件。</small>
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
  const [contribution, setContribution] = useState<number[] | null>(null);
  const openedEvent = useRef<string | null>(null);
  const memorySection = useRef<HTMLElement>(null);
  const photosSection = useRef<HTMLElement>(null);
  const uploadInput = useRef<HTMLInputElement>(null);
  const [inviteLink, setInviteLink] = useState('');
  const [shareLink, setShareLink] = useState('');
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
  return (
    <div className="r-page">
      <NavBar title="共享相册" />
      <div className="r-scroll album-books">
        {error && <ErrorState message={error} onRetry={reload} />}
        {!book && !error && (
          <Skeleton>
            <section className="r-card album-book-hero">
              <Sk w={44} h={44} r={12} />
              <Sk w={168} h={26} r={6} />
              <Sk w={128} h={15} r={5} />
              <div className="album-book-actions">
                <Sk w={120} h={44} r={12} />
              </div>
            </section>
            <section className="album-book-photos">
              <Sk w={96} h={22} r={5} />
              <div className="album-book-grid">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <div key={i}>
                    <Sk w="100%" h={112} r={8} />
                  </div>
                ))}
              </div>
            </section>
          </Skeleton>
        )}
        {book && (
          <>
            <section className="r-card album-book-hero">
              <span className="album-book-icon">
                <Images size={24} />
              </span>
              <h1>{book.title}</h1>
              <p>
                {book.photos.length} 张照片 · {Object.keys(book.members).length + 1} 位成员
              </p>
              <div className="album-book-actions">
                <Button
                  onClick={() => {
                    setCampaignUpload(undefined);
                    setPanel('upload');
                  }}
                >
                  <ImagePlus size={18} /> 上传照片
                </Button>
                {book.owner && (
                  <Button kind="ghost" onClick={() => setPanel('invite')}>
                    <UserRoundPlus size={18} /> 邀请家人
                  </Button>
                )}
              </div>
            </section>
            {requestedEvent && (!book.campaign?.open || book.campaign.id !== requestedEvent) && (
              <p className="r-card album-book-box">这次征集已结束或链接已过期。</p>
            )}
            <CampaignCard
              campaign={book.campaign}
              owner={book.owner}
              path={path}
              reload={reload}
              upload={(eventId) => {
                setCampaignUpload(eventId);
                setPanel('upload');
              }}
              filter={(ids) => {
                setView(null);
                setRecentOnly(false);
                setMatches(null);
                setContribution(ids);
                photosSection.current?.scrollIntoView({ block: 'start' });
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
                onClose={() => setPanel(null)}
              >
                <div className="album-book-box album-book-form">
                  <p className="album-sheet-p">一次最多选择 20 张照片。</p>
                  <label className="album-book-check">
                    <input type="checkbox" checked={allowPublish} onChange={(e) => setAllowPublish(e.target.checked)} />
                    允许相册创建者对外分享本次上传的照片
                  </label>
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
                        for (const file of files) {
                          try {
                            const photo = await uploadPhoto(file, () => undefined);
                            if (await addToBook(book.id, photo.id, allowPublish, campaignUpload)) added += 1;
                          } catch (e) {
                            toast(`${file.name}：${(e as Error).message}`, 'err');
                          }
                        }
                        if (added) toast(`已加入 ${added} 张照片`);
                        if (added === files.length) setPanel(null);
                      });
                    }}
                  />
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
                        setInviteLink(
                          new URL(
                            `${import.meta.env.BASE_URL}s/album/collections/join${book.campaign?.open ? `?event=${book.campaign.id}` : ''}#invite=${reply.token}`,
                            location.origin,
                          ).href,
                        );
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
                    <small>邀请链接 48 小时内有效。</small>
                  </form>
                  {inviteLink && (
                    <label>
                      把链接发给受邀家人
                      <input readOnly value={inviteLink} onFocus={(e) => e.target.select()} />
                    </label>
                  )}
                  {Object.entries(book.members).map(([memberId, name]) => (
                    <div className="album-book-member" key={memberId}>
                      <span>
                        <UsersRound size={17} /> {name}
                      </span>
                      <Button
                        kind="ghost"
                        onClick={() => run(() => api(`${path}/members/${memberId}`, { method: 'DELETE' }))}
                      >
                        撤回访问权
                      </Button>
                    </div>
                  ))}
                </div>
              </Sheet>
            )}
            <section className="album-book-photos" aria-label="相册照片" ref={photosSection}>
              <h2>相册照片</h2>
              <div className="album-book-tabs">
                <Button
                  kind="ghost"
                  aria-pressed={!recentOnly}
                  onClick={() => {
                    setRecentOnly(false);
                    setView(null);
                  }}
                >
                  全部照片
                </Button>
                <Button
                  kind="ghost"
                  aria-pressed={recentOnly}
                  disabled={!recentPhotos.length}
                  onClick={() => {
                    setRecentOnly(true);
                    setView(null);
                  }}
                >
                  家人最近上传
                </Button>
              </div>
              {!book.photos.length && (
                <div className="r-card album-book-empty">
                  <span className="album-book-icon">
                    <ImagePlus size={24} />
                  </span>
                  <strong>还没有照片</strong>
                  <p>上传第一张，和家人一起看。</p>
                </div>
              )}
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
                <Button kind="ghost" onClick={() => setContribution(null)}>
                  清除贡献者筛选
                </Button>
              )}
              <div className="album-book-grid">
                {visible.map((photo) => (
                  <div key={photo.id}>
                    <button
                      type="button"
                      onClick={() => setView(photo.id)}
                      aria-label={photo.caption || `查看照片 ${photo.id}`}
                    >
                      <AlbumImage book={book.id} photo={photo.id} />
                    </button>
                    <small>{photo.caption || `${photo.uploader}上传`}</small>
                  </div>
                ))}
              </div>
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
                <small>{current.uploader}上传</small>
                <PhotoStories key={current.id} book={book.id} photo={current.id} />
                {current.mine && <Link to={`/s/album/photo/${current.id}`}>查看原图与修复</Link>}
                {(book.owner || current.mine) && (
                  <>
                    <PhotoNotes
                      key={current.id}
                      photo={current}
                      save={(notes) =>
                        void run(() => api(`${path}/photos/${current.id}`, { method: 'PATCH', json: notes }))
                      }
                    />
                    <Button
                      kind="ghost"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm('从共享相册移出这张照片？'))
                          void run(async () => {
                            await api(`${path}/photos/${current.id}`, { method: 'DELETE' });
                            setView(null);
                            setShareLink('');
                          });
                      }}
                    >
                      移出共享相册
                    </Button>
                  </>
                )}
              </section>
            )}
            <section className="r-card album-book-box album-book-memory" ref={memorySection}>
              <div className="album-book-heading">
                <span className="album-book-icon">
                  <BookOpen size={20} />
                </span>
                <h2>回忆册</h2>
              </div>
              {!book.memory && !book.photos.length && <p>上传照片后，就可以制作回忆册。</p>}
              {book.memory && (
                <p>
                  {book.memory.title} · {book.memory.items.length} 张
                </p>
              )}
              {book.memory &&
                !draft &&
                book.memory.items
                  .filter((item) => book.photos.some((p) => p.id === item.photo_id))
                  .map((item) => (
                    <figure key={item.photo_id}>
                      <AlbumImage book={book.id} photo={item.photo_id} />
                      <figcaption>{item.caption}</figcaption>
                    </figure>
                  ))}
              {book.owner && (
                <>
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
                    {book.memory ? '编辑回忆册' : '生成回忆册草稿'}
                  </Button>
                  {draft && (
                    <MemoryEditor
                      book={book}
                      initial={draft}
                      save={(memory) =>
                        void run(async () => {
                          await api(`${path}/memory`, { method: 'PUT', json: memory });
                          setDraft(null);
                        })
                      }
                    />
                  )}
                  {!draft && book.memory && (
                    <label className="album-book-check">
                      <input
                        type="checkbox"
                        checked={includeAudio}
                        onChange={(event) => {
                          setIncludeAudio(event.target.checked);
                          setPreview(null);
                        }}
                      />
                      分享时同时带上录音者已授权的故事和原声
                    </label>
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
                      预览对外分享
                    </Button>
                  )}
                  {!draft && preview && (
                    <div className="album-book-box album-book-preview" ref={previewSection}>
                      <div className="album-book-heading">
                        <h2>发布预览</h2>
                      </div>
                      <strong>{preview.title}</strong>
                      {preview.blocked.length > 0 && (
                        <p role="status">
                          有 {preview.blocked.length} 张照片缺少分享授权或已移除。回到编辑中移出这些照片后再发布。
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
                                const result = await api<{ path: string }>(`${path}/share`, {
                                  method: 'POST',
                                  json: { include_audio: includeAudio, preview_hash: preview.preview_hash },
                                });
                                setShareLink(location.origin + result.path);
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
                  {book.sharing && (
                    <Button
                      kind="ghost"
                      disabled={busy}
                      onClick={() =>
                        run(async () => {
                          await api(`${path}/share`, { method: 'DELETE' });
                          setShareLink('');
                        })
                      }
                    >
                      撤回分享
                    </Button>
                  )}
                  {shareLink && (
                    <label>
                      分享链接
                      <input readOnly value={shareLink} onFocus={(e) => e.target.select()} />
                    </label>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
