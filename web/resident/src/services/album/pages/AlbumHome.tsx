import {
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  Download,
  History,
  ImagePlus,
  Images,
  Plus,
  Settings2,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { api, useResidentToken } from '../../../api/client';
import { ErrorState, IosSheet, Sk, Skeleton, useLoad, useTitle } from '../../../components';
import { askButler, sendToFamilyPlan } from '../../../lib/link-bus';
import { formatTime, getSummary, type Photo, type Summary } from '../api';
import { useQueue } from '../queue';
import { SkMonth, useSentinel, useTimeline } from '../timeline';
import { newVoiceSessionId } from '../voiceHistory';
import { AlbumGatherIntro } from './AlbumGatherIntro';
import { AlbumVoiceBox } from './AlbumVoiceBox';
import { PeopleTab } from './People';
import { Picker } from './Picker';
import { AlbumGlassMenu, type AlbumMenuItem, FannedStack, MemberAvatarStack } from './PotluckUi';
import { ScenesTab } from './Scenes';
import { SpaceBar } from './SpaceBar';
import './album-home.css';
import './album-glass.css';

const TABS = [
  { key: 'deck', label: '相册集' },
  { key: 'timeline', label: '照片墙' },
  { key: 'people', label: '人物' },
  { key: 'scenes', label: '场景' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const TOOLS = [
  { page: 'collections', label: '家庭共享相册', icon: Images },
  { page: 'videos', label: '回忆视频', icon: Clapperboard },
  { page: 'export', label: '打包下载', icon: Download },
  { page: 'trash', label: '回收站', icon: Trash2 },
] as const;

interface CollectionItem {
  id: number;
  title: string;
  owner: boolean;
}

function AlbumTools({ summary, onClose }: { summary: Summary; onClose: () => void }) {
  const { members, house, space } = summary;
  return (
    <IosSheet title="相册管理" className="album-manage-sheet" onClose={onClose}>
      <nav aria-label="相册工具" className="album-manage-list">
        {TOOLS.map(({ page, label, icon: Icon }) => (
          <Link key={page} to={`/s/album/${page}`} onClick={onClose}>
            <span className={`album-manage-ic is-${page}`} aria-hidden="true">
              <Icon size={17} strokeWidth={2} />
            </span>
            <span className="album-manage-lbl">{label}</span>
            <ChevronRight size={17} strokeWidth={2.1} className="album-manage-chev" aria-hidden="true" />
          </Link>
        ))}
      </nav>
      <section className="album-manage-space" aria-label="空间和可见范围">
        <SpaceBar space={space} />
        <p>
          {house} · {members.length > 1 ? `可见成员：${members.join('、')}` : '同户绑定后可见'}
        </p>
      </section>
    </IosSheet>
  );
}

/** 2 列瀑布流照片墙（1:1 复刻视频 00:03） */
function MasonryWall({ photos }: { photos: Photo[] }) {
  const strip = useMemo(() => photos.map((p) => ({ id: p.id, thumb: p.thumb })), [photos]);
  const [left, right] = useMemo(() => {
    const l: Photo[] = [];
    const r: Photo[] = [];
    let lh = 0;
    let rh = 0;
    for (const p of photos) {
      const ratio = p.width > 0 && p.height > 0 ? Math.min(1.42, Math.max(0.75, p.height / p.width)) : 1.15;
      if (lh <= rh) {
        l.push(p);
        lh += ratio;
      } else {
        r.push(p);
        rh += ratio;
      }
    }
    return [l, r];
  }, [photos]);

  const renderTile = (p: Photo, idx: number) => {
    const ratio =
      p.width > 0 && p.height > 0 ? Math.min(1.42, Math.max(0.75, p.height / p.width)) : idx % 2 === 0 ? 1.28 : 1.02;
    return (
      <Link
        key={p.id}
        to={`/s/album/photo/${p.id}`}
        state={{ strip }}
        className="pa-tile"
        style={{ aspectRatio: `1 / ${ratio.toFixed(2)}` }}
        aria-label={`${formatTime(p.taken_at ?? p.uploaded_at, false)}照片`}
      >
        <img src={p.thumb} alt="" loading="lazy" decoding="async" />
      </Link>
    );
  };

  return (
    <div className="pa-masonry">
      <div className="pa-col">{left.map(renderTile)}</div>
      <div className="pa-col">{right.map(renderTile)}</div>
    </div>
  );
}

function Library({
  showIntro = false,
  onIntroDone,
}: {
  showIntro?: boolean;
  onIntroDone?: () => void;
}) {
  const navigate = useNavigate();
  const { version } = useQueue();
  const [params, setParams] = useSearchParams();
  const tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'deck';
  const [summary, reloadSummary, summaryError] = useLoad(getSummary, [version]);
  const [collections] = useLoad(async () => {
    try {
      return await api<CollectionItem[]>('/api/album/collections');
    } catch {
      return [] as CollectionItem[];
    }
  }, [version]);
  const timeline = useTimeline(version);
  const sentinel = useSentinel(timeline.more);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [defaultSession] = useState(newVoiceSessionId);
  const activeSession = params.get('voice') || defaultSession;
  useTitle('AI 相册');

  const setParam = (key: string, value?: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const onTab = (t: Tab) => setParam('tab', t === 'deck' ? undefined : t);

  const handleBack = () => {
    if (tab !== 'deck') {
      onTab('deck');
      return;
    }
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) navigate(-1);
    else navigate('/demo/svc', { replace: true });
  };

  const menuItems: AlbumMenuItem[] = [
    {
      key: 'ai',
      label: '问 AI 管家策划相册',
      icon: <Sparkles size={16} />,
      onClick: () =>
        askButler(navigate, {
          prompt: `家里 AI 相册目前有 ${summary?.members.length ?? 0} 位家庭成员共同使用，帮我推荐 3 个温馨的家庭共享相册主题，以及如何挑照片做成回忆视频。`,
          source: { kind: 'link', label: 'AI 相册', to: '/s/album/' },
        }),
    },
    {
      key: 'plan',
      label: '整理老照片进家庭规划',
      icon: <CalendarPlus size={16} />,
      onClick: () =>
        sendToFamilyPlan(navigate, {
          title: '整理家庭老照片',
          content: '周末挑 10-20 张老照片上传到 AI 相册修复入册，并请长辈录一段语音故事。',
          source: { kind: 'link', label: 'AI 相册', to: '/s/album/' },
        }),
    },
    {
      key: 'voice',
      label: '语音会话历史',
      icon: <History size={16} />,
      onClick: () => navigate('/s/album/voice-history'),
    },
    {
      key: 'collections',
      label: '家庭共享相册',
      icon: <Images size={16} />,
      onClick: () => navigate('/s/album/collections'),
    },
    { key: 'videos', label: '回忆视频', icon: <Clapperboard size={16} />, onClick: () => navigate('/s/album/videos') },
    { key: 'export', label: '打包下载', icon: <Download size={16} />, onClick: () => navigate('/s/album/export') },
    { key: 'trash', label: '回收站', icon: <Trash2 size={16} />, onClick: () => navigate('/s/album/trash') },
    {
      key: 'manage',
      label: '空间与管理',
      icon: <Settings2 size={16} />,
      dividerBefore: true,
      onClick: () => setToolsOpen(true),
    },
  ];

  if (summaryError) {
    return (
      <>
        <header className="pa-header">
          <div className="pa-header-left">
            <button type="button" className="pa-glass-btn" aria-label="返回" onClick={handleBack}>
              <ChevronLeft size={21} strokeWidth={2.2} />
            </button>
          </div>
          <h1 className="pa-title">AI 相册</h1>
          <div className="pa-header-right" />
        </header>
        <ErrorState message={summaryError} onRetry={reloadSummary} />
      </>
    );
  }

  if (!summary) {
    return (
      <>
        <header className="pa-header">
          <div className="pa-header-left">
            <button type="button" className="pa-glass-btn" aria-label="返回" onClick={handleBack}>
              <ChevronLeft size={21} strokeWidth={2.2} />
            </button>
          </div>
          <h1 className="pa-title">AI 相册</h1>
          <div className="pa-header-right" />
        </header>
        <div className="r-scroll pa-scroll" style={{ paddingInline: 20 }}>
          <Skeleton>
            <Sk w="100%" h={176} r={30} style={{ marginTop: 18 }} />
            <Sk w={128} h={24} style={{ margin: '16px auto 8px' }} />
            <Sk w={84} h={14} style={{ margin: '0 auto 28px' }} />
            <SkMonth w={44} n={4} />
          </Skeleton>
        </div>
      </>
    );
  }

  const { upload, space, members } = summary;
  const noPhotos = !timeline.photos.length;
  const tabIdx = Math.max(
    0,
    TABS.findIndex((t) => t.key === tab),
  );
  const topThumbs = timeline.photos.slice(0, 3).map((p) => p.thumb);

  return (
    <>
      {showIntro && !noPhotos && onIntroDone && (
        <AlbumGatherIntro
          photos={timeline.photos}
          total={space.photos || timeline.photos.length}
          memberCount={members.length}
          onEnter={onIntroDone}
          onBack={handleBack}
        />
      )}
      <div className="album-home-body" inert={toolsOpen || (showIntro && !noPhotos)}>
        <header className="pa-header">
          <div className="pa-header-left">
            <button type="button" className="pa-glass-btn" aria-label="返回" onClick={handleBack}>
              <ChevronLeft size={21} strokeWidth={2.2} />
            </button>
          </div>
          <h1 className="pa-title">AI 相册</h1>
          <div className="pa-header-right">
            <Picker limits={upload} className="pa-glass-btn" label="上传照片">
              <Plus size={20} strokeWidth={2.3} aria-hidden="true" />
            </Picker>
            <AlbumGlassMenu items={menuItems} ariaLabel="相册更多操作" />
          </div>
        </header>

        <div className="r-scroll pa-scroll">
          <div className="pa-seg" role="tablist" aria-label="浏览相册">
            <span className="pa-seg-pill" style={{ transform: `translateX(${tabIdx * 100}%)` }} aria-hidden="true" />
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                className={`pa-seg-btn${tab === t.key ? ' on' : ''}`}
                onClick={() => onTab(t.key)}
              >
                {t.label}
              </button>
            ))}
          </div>

          {tab === 'deck' && (
            <div className="pa-deck">
              <button type="button" className="pa-deck-item" onClick={() => onTab('timeline')}>
                <div className="pa-deck-stage">
                  <FannedStack thumbs={topThumbs} />
                </div>
                <h2 className="pa-deck-name">家庭全部回忆</h2>
                <p className="pa-deck-count">{space.photos} 张回忆</p>
                <MemberAvatarStack members={members} />
              </button>

              {(collections ?? []).map((book, i) => {
                const start = ((i + 1) * 3) % Math.max(1, timeline.photos.length);
                const slice = timeline.photos.slice(start, start + 3).map((p) => p.thumb);
                return (
                  <Link key={book.id} to={`/s/album/collections/${book.id}`} className="pa-deck-item">
                    <div className="pa-deck-stage">
                      <FannedStack thumbs={slice.length ? slice : topThumbs} />
                    </div>
                    <h2 className="pa-deck-name">{book.title}</h2>
                    <p className="pa-deck-count">{book.owner ? '我创建的共享相册' : '家人共享相册'}</p>
                    <MemberAvatarStack members={members} />
                  </Link>
                );
              })}

              <Link to="/s/album/collections" className="pa-deck-new">
                <Plus size={16} strokeWidth={2.3} aria-hidden="true" />
                新建或管理共享相册
              </Link>
            </div>
          )}

          {tab === 'timeline' && (
            <div className="pa-tab-pane">
              <div className="pa-album-head">
                <div>
                  <h2>家庭全部回忆</h2>
                  <small>{space.photos} 张回忆</small>
                </div>
                <MemberAvatarStack members={members} size={30} />
              </div>

              {noPhotos && !timeline.error && !timeline.done && (
                <div style={{ paddingInline: 16 }}>
                  <Skeleton>
                    <SkMonth w={44} n={6} />
                  </Skeleton>
                </div>
              )}
              {noPhotos && !timeline.error && timeline.done && (
                <div className="album-welcome">
                  <span className="album-empty-mark" aria-hidden="true">
                    <Images size={28} strokeWidth={1.65} />
                  </span>
                  <h2>还没有家庭照片</h2>
                  <p>上传后，可以用语音找照片或做回忆视频。</p>
                  <Picker limits={upload} className="r-btn" label="上传第一张照片">
                    <ImagePlus size={18} /> 上传第一张照片
                  </Picker>
                </div>
              )}
              {!noPhotos && <MasonryWall photos={timeline.photos} />}
              <div ref={sentinel} />
              {timeline.error && <ErrorState message={timeline.error} onRetry={timeline.retry} />}
              {!timeline.error && !noPhotos && !timeline.done && <p className="album-end">正在加载更早的照片…</p>}
            </div>
          )}

          {tab === 'people' && (
            <div className="pa-tab-pane" style={{ paddingInline: 4 }}>
              <PeopleTab />
            </div>
          )}

          {tab === 'scenes' && (
            <div className="pa-tab-pane" style={{ paddingInline: 4 }}>
              <ScenesTab />
            </div>
          )}
        </div>

        {tab === 'timeline' && !noPhotos && (
          <Picker limits={upload} className="pa-coral-fab" label="上传照片">
            <Plus size={25} strokeWidth={2.4} aria-hidden="true" />
          </Picker>
        )}

        <AlbumVoiceBox
          upload={upload}
          voiceReady={summary.voice_ready}
          key={activeSession}
          sessionId={activeSession}
          onNew={() => setParam('voice', newVoiceSessionId())}
        />
      </div>
      {toolsOpen && <AlbumTools summary={summary} onClose={() => setToolsOpen(false)} />}
    </>
  );
}

export default function AlbumHome({
  showIntro = false,
  onIntroDone,
}: {
  showIntro?: boolean;
  onIntroDone?: () => void;
}) {
  const token = useResidentToken();
  const { pathname, search } = useLocation();
  const navigate = useNavigate();
  return (
    <div className="r-page album-home pa-page">
      {token ? (
        <Library key={token} showIntro={showIntro} onIntroDone={onIntroDone} />
      ) : (
        <>
          <header className="pa-header">
            <div className="pa-header-left">
              <button
                type="button"
                className="pa-glass-btn"
                aria-label="返回"
                onClick={() => navigate('/demo/svc', { replace: true })}
              >
                <ChevronLeft size={21} strokeWidth={2.2} />
              </button>
            </div>
            <h1 className="pa-title">AI 相册</h1>
            <div className="pa-header-right" />
          </header>
          <div className="r-scroll album-welcome">
            <span className="album-empty-mark" aria-hidden="true">
              <Images size={28} strokeWidth={1.65} />
            </span>
            <h2>登录后查看家庭相册</h2>
            <p>与同户家人一起整理照片、修复旧照，制作回忆视频。</p>
            <Link className="r-btn" to={`/demo/account/login?next=${encodeURIComponent(pathname + search)}`}>
              居民登录
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
