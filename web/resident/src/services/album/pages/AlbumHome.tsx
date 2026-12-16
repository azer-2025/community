import { ChevronRight, Clapperboard, Download, History, ImagePlus, Images, Plus, Trash2 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useResidentToken } from '../../../api/client';
import { ErrorState, Sk, Skeleton, useLoad } from '../../../components';
import { IosSheet } from '../AlbumControls';
import { NavBar } from '../AlbumNavBar';
import { getSummary, type Summary } from '../api';
import { useQueue } from '../queue';
import { MonthGrid, SkMonth, useSentinel, useTimeline } from '../timeline';
import { newVoiceSessionId } from '../voiceHistory';
import { AlbumVoiceBox } from './AlbumVoiceBox';
import { PeopleTab } from './People';
import { Picker } from './Picker';
import { ScenesTab } from './Scenes';
import { SpaceBar } from './SpaceBar';
import './album-home.css';
import './album-glass.css';

const TABS = [
  { key: 'timeline', label: '时间线' },
  { key: 'people', label: '人物' },
  { key: 'scenes', label: '场景' },
] as const;
type Tab = (typeof TABS)[number]['key'];

const TOOLS = [
  { page: 'collections', label: '共享相册', icon: Images },
  { page: 'videos', label: '回忆视频', icon: Clapperboard },
  { page: 'export', label: '打包下载', icon: Download },
  { page: 'trash', label: '回收站', icon: Trash2 },
] as const;

/** 没有可展示的照片时只画插图，不用示例照片冒充居民的内容。 */
function AlbumArt() {
  return (
    <span className="album-empty-mark" aria-hidden="true">
      <Images size={28} strokeWidth={1.65} />
    </span>
  );
}

function AlbumTools({ summary, onClose }: { summary: Summary; onClose: () => void }) {
  const { members, house, space } = summary;
  return (
    <IosSheet title="相册管理" className="album-manage-sheet" onClose={onClose}>
      <nav aria-label="相册工具" className="album-manage-list">
        {TOOLS.map(({ page, label, icon: Icon }, i) => (
          <Link
            key={page}
            to={`/s/album/${page}`}
            aria-label={page === 'collections' ? '家庭共享相册' : label}
            ref={
              i === 0
                ? (item) => {
                    item?.focus({ preventScroll: true });
                  }
                : undefined
            }
            onClick={onClose}
          >
            <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
            <span>{label}</span>
            <ChevronRight size={16} aria-hidden="true" />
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

/** 当前分类保存在原有的 ?tab 中，返回时沿用导航栈的位置。 */
function Categories({ id, tab, onChange }: { id: string; tab: Tab; onChange: (t: Tab) => void }) {
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const count = TABS.length;
    let next: number;
    switch (e.key) {
      case 'ArrowLeft':
        next = (index + count - 1) % count;
        break;
      case 'ArrowRight':
        next = (index + 1) % count;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = count - 1;
        break;
      default:
        return;
    }
    e.preventDefault();
    e.currentTarget.parentElement?.querySelectorAll('button')[next].focus();
    onChange(TABS[next].key);
  };

  return (
    <div className="album-categories" data-tab={tab} role="tablist" aria-label="浏览照片">
      {TABS.map(({ key, label }, i) => (
        <button
          key={key}
          id={`${id}-${key}`}
          type="button"
          role="tab"
          tabIndex={key === tab ? 0 : -1}
          aria-selected={key === tab}
          aria-controls={id}
          onClick={() => onChange(key)}
          onKeyDown={(e) => onKey(e, i)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function TimelineSkeleton() {
  return (
    <Skeleton className="album-print">
      <SkMonth w={44} n={6} />
    </Skeleton>
  );
}

function Library() {
  const { version } = useQueue();
  const [params, setParams] = useSearchParams();
  const id = useId();
  const tab = TABS.find((t) => t.key === params.get('tab'))?.key ?? 'timeline';
  const [summary, reloadSummary, summaryError] = useLoad(getSummary, [version]);
  const timeline = useTimeline(version);
  const sentinel = useSentinel(timeline.more);
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsButton = useRef<HTMLButtonElement>(null);
  const hadTools = useRef(false);
  useEffect(() => {
    if (!toolsOpen && hadTools.current) toolsButton.current?.focus({ preventScroll: true });
    hadTools.current = toolsOpen;
  }, [toolsOpen]);
  const closeTools = () => setToolsOpen(false);
  const [defaultSession] = useState(newVoiceSessionId);
  const activeSession = params.get('voice') || defaultSession;
  const setParam = (key: string, value?: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const onTab = (t: Tab) => setParam('tab', t === 'timeline' ? undefined : t);
  const noPhotos = !timeline.photos.length;

  if (summaryError)
    return (
      <>
        <NavBar title="AI 相册" />
        <ErrorState message={summaryError} onRetry={reloadSummary} />
      </>
    );
  if (!summary)
    return (
      <>
        <NavBar title="AI 相册" />
        <div className="r-scroll">
          <Skeleton className="album-info-sk">
            <Sk w="48%" h={28} />
            <Sk w="100%" h={44} />
          </Skeleton>
          <TimelineSkeleton />
        </div>
      </>
    );
  const { upload, space } = summary;
  const showUpload = space.photos > 0 || tab !== 'timeline' || Boolean(timeline.error);

  return (
    <>
      <div className="album-home-body" inert={toolsOpen}>
        <NavBar
          title="AI 相册"
          right={
            <Link to="/s/album/voice-history" className="album-import" aria-label="会话历史">
              <History size={17} aria-hidden />
              历史
            </Link>
          }
        />
        <div className="r-scroll album-home-scroll">
          <section className="album-library-row" aria-label="家庭相册">
            <div>
              <h2>
                家庭相册 <span className="album-photo-count">{space.photos} 张</span>
              </h2>
              {space.warn && <p className="album-capacity-warning">空间将满</p>}
            </div>
            <div className="album-library-actions">
              {showUpload && (
                <Picker limits={upload} className="album-add-photo" label="上传照片">
                  <Plus size={16} aria-hidden="true" /> 上传
                </Picker>
              )}
              <button
                type="button"
                className="album-manage"
                aria-haspopup="dialog"
                aria-expanded={toolsOpen}
                aria-label="相册管理"
                ref={toolsButton}
                onClick={() => setToolsOpen(true)}
              >
                管理 <ChevronRight size={15} aria-hidden="true" />
              </button>
            </div>
          </section>
          <Categories id={id} tab={tab} onChange={onTab} />
          <div role="tabpanel" id={id} aria-labelledby={`${id}-${tab}`}>
            {tab === 'people' && <PeopleTab />}
            {tab === 'scenes' && <ScenesTab />}
            {tab === 'timeline' && (
              <>
                {noPhotos && !timeline.error && !timeline.done && <TimelineSkeleton />}
                {noPhotos && !timeline.error && timeline.done && (
                  <div className="album-welcome">
                    <AlbumArt />
                    <h2>还没有家庭照片</h2>
                    <p>上传后，可以用语音找照片。</p>
                    {!showUpload && (
                      <Picker limits={upload} className="r-btn" label="上传第一张照片">
                        <ImagePlus size={18} /> 上传第一张照片
                      </Picker>
                    )}
                  </div>
                )}
                {!noPhotos && (
                  <div className="album-print">
                    <MonthGrid photos={timeline.photos} />
                  </div>
                )}
                <div ref={sentinel} />
                {timeline.error && <ErrorState message={timeline.error} onRetry={timeline.retry} />}
                {!timeline.error && !noPhotos && !timeline.done && <p className="album-end">正在加载更早的照片…</p>}
              </>
            )}
          </div>
        </div>
        <AlbumVoiceBox
          upload={upload}
          voiceReady={summary.voice_ready}
          key={activeSession}
          sessionId={activeSession}
          onNew={() => setParam('voice', newVoiceSessionId())}
        />
      </div>
      {toolsOpen && <AlbumTools summary={summary} onClose={closeTools} />}
    </>
  );
}

export default function AlbumHome() {
  const token = useResidentToken();
  const { pathname, search } = useLocation();
  return (
    <div className="r-page album-home">
      {token ? (
        <Library key={token} />
      ) : (
        <>
          <NavBar title="AI 相册" />
          <div className="r-scroll album-welcome">
            <AlbumArt />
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
