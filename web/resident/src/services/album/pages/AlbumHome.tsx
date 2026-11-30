import { ChevronRight, Images, Plus } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, useLoad } from '../../../components';
import { getSummary } from '../api';
import { useQueue } from '../queue';
import { MonthGrid, SkMonth, useSentinel, useTimeline } from '../timeline';
import { PeopleTab } from './People';
import { Picker } from './Picker';
import { ScenesTab } from './Scenes';
import { SearchBox } from './SearchBox';
import { SpaceBar } from './SpaceBar';

const TABS = [
  { key: 'timeline', label: '时间线' },
  { key: 'people', label: '人物' },
  { key: 'scenes', label: '场景' },
] as const;
type Tab = (typeof TABS)[number]['key'];

/** 时间线、人物（A3-34）、场景（A3-33）三个分页，分页记在地址里（?tab=people），从人物页返回还停在人物 */
function Tabs({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  const i = TABS.findIndex((t) => t.key === tab);
  return (
    <div className="album-tabs" role="tablist" style={{ '--i': i } as React.CSSProperties}>
      <i className="album-tabs-ind" aria-hidden />
      {TABS.map((t) => (
        <button key={t.key} type="button" role="tab" aria-selected={t.key === tab} onClick={() => onChange(t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** 「回忆视频 · 回收站 · 打包下载」三个入口，不依赖数据，骨架里也照常显示 */
function MoreLinks() {
  return (
    <nav className="album-more" aria-label="更多">
      <Link to="/s/album/videos">
        <Emoji e="🎬" size={20} tile={38} color="#ff8a3d" />
        回忆视频
      </Link>
      <Link to="/s/album/trash">
        <Emoji e="🗑️" size={20} tile={38} color="#8e8e93" />
        回收站
      </Link>
      <Link to="/s/album/export">
        <Emoji e="📦" size={20} tile={38} color="#3370ff" />
        打包下载
      </Link>
    </nav>
  );
}

/** 时间线第一页还没回来：本月 9 张、上个月 6 张的方格 */
function TimelineSkeleton() {
  return (
    <Skeleton>
      <SkMonth w={44} n={9} />
      <SkMonth w={36} n={6} />
    </Skeleton>
  );
}

/** 家庭空间卡还没回来：「家庭空间 17.3 MB / 5.0 GB」一行、百分比、8px 进度条 */
function SpaceSkeleton() {
  return (
    <Skeleton>
      <div className="r-card album-space">
        <div className="album-space-t album-sk-ln" style={{ height: 23 }}>
          <Sk w={168} h={15} r={5} />
          <Sk w={26} h={15} r={5} />
        </div>
        <Sk w="100%" h={8} r={4} style={{ marginTop: 8 }} />
      </div>
    </Skeleton>
  );
}

export default function AlbumHome() {
  const { version } = useQueue();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'timeline') as Tab;
  const [summary, reloadSummary, summaryError] = useLoad(getSummary, [version]);
  const timeline = useTimeline(version);
  const sentinel = useSentinel(timeline.more);
  const onTab = (t: Tab) => setParams(t === 'timeline' ? {} : { tab: t }, { replace: true });

  const add = summary && (
    <Picker limits={summary.upload} className="album-add" label="上传照片">
      <Plus size={26} strokeWidth={2} />
    </Picker>
  );

  if (summaryError)
    return (
      <div className="r-page">
        <NavBar title="家庭相册" />
        <ErrorState message={summaryError} onRetry={reloadSummary} />
      </div>
    );
  const space = summary?.space;
  const family = !!summary && summary.members.length > 1;
  const shared = family ? `${summary?.members.length} 位家人共享` : '家人绑定这套房后也能看到';
  const first = !timeline.done && !timeline.photos.length && !timeline.error; // 第一页还没回来
  const empty = timeline.done && !timeline.photos.length;
  return (
    <div className="r-page">
      <NavBar title="家庭相册" right={add} />
      <div className="r-scroll">
        <Link className="r-card album-book-entry" to="/s/album/collections">
          <span className="album-book-icon">
            <Images size={20} />
          </span>
          <span>家庭共享相册</span>
          <ChevronRight size={18} />
        </Link>
        {summary ? (
          <p className="album-who">
            {summary.house} · {shared}
          </p>
        ) : (
          <Skeleton>
            <p className="album-who album-sk-ln" style={{ height: 23 }}>
              <Sk w={190} h={15} r={5} />
            </p>
          </Skeleton>
        )}
        <SearchBox />
        <Tabs tab={tab} onChange={onTab} />
        {tab === 'people' && <PeopleTab />}
        {tab === 'scenes' && <ScenesTab />}
        {tab === 'timeline' && (
          <>
            {space ? <SpaceBar space={space} /> : <SpaceSkeleton />}
            <MoreLinks />
            {(first || (empty && !summary)) && <TimelineSkeleton />}
            {empty && summary ? (
              <div className="album-empty">
                <Emoji e="🖼️" size={42} />
                <p>还没有照片</p>
                <small>
                  {family
                    ? `传上来的照片，${summary.members.join('、')}都能看到`
                    : '传上来的照片，家人绑定这套房后都能看到'}
                </small>
                <Picker limits={summary.upload} className="r-btn" label="上传照片">
                  上传照片
                </Picker>
              </div>
            ) : (
              <MonthGrid photos={timeline.photos} />
            )}
            <div ref={sentinel} />
            {timeline.error ? (
              <ErrorState message={timeline.error} onRetry={timeline.retry} />
            ) : (
              !empty &&
              !first &&
              space && <p className="album-end">{timeline.done ? `共 ${space.photos} 张` : '正在加载更早的照片…'}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
