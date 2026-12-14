import { ChevronDown, Clapperboard, Download, History, ImagePlus, Images, Plus, Sparkles, Trash2 } from 'lucide-react';
import { type KeyboardEvent, useId, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useResidentToken } from '../../../api/client';
import { ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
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
  const id = useId();
  return (
    <svg aria-hidden="true" className="album-art" viewBox="0 0 192 144" fill="none">
      <defs>
        <linearGradient id={`${id}body`} x2=".24" y2="1">
          <stop stopColor="#f8fbff" />
          <stop offset="1" stopColor="#d2e2ff" />
        </linearGradient>
        <linearGradient id={`${id}lens`} x2=".75" y2="1">
          <stop stopColor="#6dd8ff" />
          <stop offset=".52" stopColor="#4182fd" />
          <stop offset="1" stopColor="#8354eb" />
        </linearGradient>
      </defs>
      <g transform="rotate(-8 94 79)">
        <rect x="46" y="32" width="23" height="12" rx="4" fill="#7ca8ff" />
        <path
          d="M52 40H73L80 29Q82 26 87 26H111Q116 26 119 30L125 40H139Q158 40 158 59V103Q158 122 139 122H52Q33 122 33 103V59Q33 40 52 40Z"
          fill={`url(#${id}body)`}
          stroke="#bfcef2"
        />
        <circle cx="96" cy="80" r="34" fill="#b4c6ec" />
        <circle cx="96" cy="78" r="33" fill="white" />
        <circle cx="96" cy="78" r="27" fill={`url(#${id}lens)`} />
        <circle cx="96" cy="78" r="18" fill="#2345ba" opacity=".55" />
        <circle cx="88" cy="69" r="7" fill="white" opacity=".85" />
        <circle cx="105" cy="86" r="3.5" fill="white" opacity=".55" />
        <rect x="130" y="51" width="17" height="8" rx="4" fill="white" />
      </g>
      <path d="M153 3Q155 21 171 22Q155 24 153 41Q151 24 135 22Q151 20 153 3" fill="#ffaf31" />
      <path d="M26 34Q27 45 37 46Q27 47 26 58Q25 47 15 46Q25 45 26 34" fill="#7f9ffb" />
      <circle cx="172" cy="49" r="4" fill="#ffa984" />
    </svg>
  );
}

function FamilyInfo({ summary }: { summary: Summary }) {
  const { members, house, space, upload } = summary;
  return (
    <section className="album-cover">
      <svg viewBox="0 0 280 160" aria-hidden="true" className="album-hills">
        <circle cx="154" cy="62" r="20" fill="#ffe3ad" />
        <path d="M102 108Q165 52 203 75T280 49V160H102Z" fill="#c8d5fd" />
        <path d="M32 160Q137 66 178 97T280 85V160H42Z" fill="#a6bef7" />
        <path d="M105 160Q167 133 219 113T280 100V160Z" fill="#749dee" />
        <path
          d="M105 45q5-2 8 3 3-7 9-7m-38 19q4-1 6 2 2-5 7-5"
          stroke="#577bb7"
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
        />
      </svg>
      <div className="album-cover-title">
        <h2>家庭相册</h2>
        <Picker limits={upload} className="album-upload-secondary" label="上传照片">
          <Plus size={16} aria-hidden />
          上传
        </Picker>
      </div>
      <details className="album-family" open={space.warn}>
        <summary>
          {space.photos} 张照片 · <span className={space.warn ? 'warn' : undefined}>已用 {space.percent}%</span>
          <ChevronDown aria-hidden size={14} />
        </summary>
        <SpaceBar space={space} />
        {members.length > 1 && <p>可见成员：{members.join('、')}</p>}
      </details>
      <p className="album-visibility">
        {house} · {members.length > 1 ? `${members.length} 位家人可见` : '同户绑定后可见'}
      </p>
    </section>
  );
}

function Shortcuts() {
  return (
    <nav aria-label="相册工具" className="album-tools">
      {TOOLS.map(({ page, label, icon: Icon }) => (
        <Link key={page} to={`/s/album/${page}`} aria-label={page === 'collections' ? '家庭共享相册' : label}>
          <span>
            <Icon size={22} strokeWidth={1.8} aria-hidden />
          </span>
          {label}
        </Link>
      ))}
    </nav>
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
    <div className="album-categories" role="tablist" aria-label="浏览照片">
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
            <Sk w="68%" h={15} />
            <Sk w="100%" h={44} />
          </Skeleton>
          <Shortcuts />
          <TimelineSkeleton />
        </div>
      </>
    );
  const { upload, space } = summary;
  return (
    <>
      <NavBar
        title="AI 相册"
        right={
          <Link to="/s/album/voice-history" className="album-import" aria-label="会话历史">
            <History size={17} aria-hidden />
            历史
          </Link>
        }
      />
      <div className="r-scroll">
        <FamilyInfo summary={summary} />
        <Shortcuts />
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
                  <p>上传照片后，可以用文字或语音查找</p>
                  <Picker limits={upload} className="r-btn" label="上传第一张照片">
                    <ImagePlus size={18} /> 上传第一张照片
                  </Picker>
                </div>
              )}
              {!noPhotos && (
                <div className="album-print">
                  <p className="album-restore-tip">
                    <Sparkles aria-hidden size={15} />
                    点开照片可修复、上色
                  </p>
                  <MonthGrid photos={timeline.photos} />
                </div>
              )}
              <div ref={sentinel} />
              {timeline.error ? (
                <ErrorState message={timeline.error} onRetry={timeline.retry} />
              ) : (
                !noPhotos && (
                  <p className="album-end">{timeline.done ? `共 ${space.photos} 张` : '正在加载更早的照片…'}</p>
                )
              )}
            </>
          )}
        </div>
      </div>
      <AlbumVoiceBox
        upload={upload}
        key={activeSession}
        sessionId={activeSession}
        onNew={() => setParam('voice', newVoiceSessionId())}
      />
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
