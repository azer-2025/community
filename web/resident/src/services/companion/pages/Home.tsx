import { ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, getHome, MOOD_TONE } from '../api';

const FOOT = '陪伴聊天由 AI 生成，聊的内容只有您自己看得到；家里人只看到情绪好不好。';

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return '早上好';
  if (h < 14) return '中午好';
  if (h < 18) return '下午好';
  return '晚上好';
}

/** 首页：大字大按钮，四个入口（陪我聊天、读报、听戏、子女留言）；家属看到「看看家里老人」。 */
export default function Home() {
  const [data, reload, error] = useLoad(getHome);
  return (
    <div className="r-page cp-page">
      <NavBar title="老人陪伴" />
      <div className="r-scroll">
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : !data ? (
          <HomeSkeleton />
        ) : (
          <>
            <section className="cp-hero">
              <h2>
                {data.name}，{greeting()}！
              </h2>
              <p>
                想说说话、听听报、听段戏，点下面的大按钮就行。
                {data.last_mood_name && (
                  <>
                    {' '}
                    上次聊天您挺
                    <b style={{ color: MOOD_TONE[data.last_mood as keyof typeof MOOD_TONE] }}>{data.last_mood_name}</b>
                    的。
                  </>
                )}
              </p>
            </section>
            <Tiles unplayed={data.unplayed} />
            {data.elders.length > 0 && (
              <>
                <h3 className="cp-h3">看看家里老人</h3>
                <div className="cp-list">
                  {data.elders.map((e) => (
                    <Link key={e.id} to={`${BASE}/family?e=${e.id}`} className="cp-row">
                      <Emoji e="👵" size={24} tile={44} color="#e8833a" />
                      <span>
                        <b>{e.name}</b>
                        <small>{e.kind === 'household' ? '同户家人' : '授权家属'} · 情绪周报、给老人留言</small>
                      </span>
                      <ChevronRight size={18} />
                    </Link>
                  ))}
                </div>
              </>
            )}
            <p className="cp-foot">{FOOT}</p>
          </>
        )}
      </div>
    </div>
  );
}

/** 四个大按钮（不依赖数据，加载中也照常显示；只有「几条没听」等数据回来再补） */
function Tiles({ unplayed }: { unplayed: number }) {
  return (
    <div className="cp-tiles">
      <Link to={`${BASE}/chat`} className="cp-tile big" style={{ '--c': '#e8833a' } as CSSProperties}>
        <Emoji e="💬" size={34} tile={64} color="#e8833a" />
        <b>陪我聊天</b>
        <small>按住说话，说什么都行</small>
      </Link>
      <Link to={`${BASE}/paper`} className="cp-tile" style={{ '--c': '#3370ff' } as CSSProperties}>
        <Emoji e="📰" size={30} tile={56} color="#3370ff" />
        <b>读报</b>
      </Link>
      <Link to={`${BASE}/operas`} className="cp-tile" style={{ '--c': '#c2255c' } as CSSProperties}>
        <Emoji e="🎭" size={30} tile={56} color="#c2255c" />
        <b>听戏</b>
      </Link>
      <Link to={`${BASE}/messages`} className="cp-tile wide" style={{ '--c': '#2f9e44' } as CSSProperties}>
        <Emoji e="💌" size={30} tile={56} color="#2f9e44" />
        <b>子女留言</b>
        {unplayed > 0 && <em className="cp-badge">{unplayed} 条没听</em>}
      </Link>
    </div>
  );
}

/** 首页骨架：橙色问候卡（标题一行 + 两行说明）；四个入口和底部说明不依赖数据照常显示；「看看家里老人」先画一行 */
function HomeSkeleton() {
  return (
    <>
      <Skeleton>
        <section className="cp-hero">
          <Sk w="62%" h={32} className="cp-sk-on" style={{ margin: '4px 0' }} />
          <span className="cp-sk-lines">
            <Sk w="94%" h={18} className="cp-sk-on" />
            <Sk w="58%" h={18} className="cp-sk-on" />
          </span>
        </section>
      </Skeleton>
      <Tiles unplayed={0} />
      <Skeleton>
        <h3 className="cp-h3">
          <Sk w={108} h={18} />
        </h3>
        <div className="cp-list">
          <div className="cp-row">
            <Sk w={44} h={44} r={14} />
            <span>
              <SkText widths={['30%', '78%']} size={17} gap={8} />
            </span>
            <Sk w={18} h={18} r={4} />
          </div>
        </div>
      </Skeleton>
      <p className="cp-foot">{FOOT}</p>
    </>
  );
}
