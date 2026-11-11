import { Archive, Clapperboard, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { getSummary } from '../api';
import { useQueue } from '../queue';
import { MonthGrid, useSentinel, useTimeline } from '../timeline';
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

export default function AlbumHome() {
  const { version } = useQueue();
  const [params, setParams] = useSearchParams();
  const tab = (TABS.find((t) => t.key === params.get('tab'))?.key ?? 'timeline') as Tab;
  const [summary, reloadSummary, summaryError] = useLoad(getSummary, [version]);
  const timeline = useTimeline(version);
  const sentinel = useSentinel(timeline.more);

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
  if (!summary)
    return (
      <div className="r-page">
        <NavBar title="家庭相册" />
        <Loading />
      </div>
    );

  const { space } = summary;
  const family = summary.members.length > 1;
  const shared = family ? `${summary.members.length} 位家人共享` : '家人绑定这套房后也能看到';
  const first = !timeline.done && !timeline.photos.length && !timeline.error; // 第一页还没回来
  const empty = timeline.done && !timeline.photos.length;
  return (
    <div className="r-page">
      <NavBar title="家庭相册" right={add} />
      <div className="r-scroll">
        <p className="album-who">
          {summary.house} · {shared}
        </p>
        <SearchBox />
        <Tabs tab={tab} onChange={(t) => setParams(t === 'timeline' ? {} : { tab: t }, { replace: true })} />
        {tab === 'people' && <PeopleTab />}
        {tab === 'scenes' && <ScenesTab />}
        {tab === 'timeline' && (
          <>
            <SpaceBar space={space} />
            <nav className="album-more" aria-label="更多">
              <Link to="/s/album/videos">
                <Clapperboard size={20} strokeWidth={1.8} />
                回忆视频
              </Link>
              <Link to="/s/album/trash">
                <Trash2 size={20} strokeWidth={1.8} />
                回收站
              </Link>
              <Link to="/s/album/export">
                <Archive size={20} strokeWidth={1.8} />
                打包下载
              </Link>
            </nav>
            {first && <Loading variant="grid" />}
            {empty ? (
              <div className="album-empty">
                <ImagePlus size={40} strokeWidth={1.5} />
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
              !first && <p className="album-end">{timeline.done ? `共 ${space.photos} 张` : '正在加载更早的照片…'}</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
