import { ChevronRight, HeartHandshake, Mail, MessageCircle, Music, Newspaper } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState, Loading, NavBar, useLoad } from '../../../components';
import { BASE, getHome, MOOD_TONE } from '../api';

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
          <Loading />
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
            <div className="cp-tiles">
              <Link to={`${BASE}/chat`} className="cp-tile big" style={{ '--c': '#e8833a' } as CSSProperties}>
                <MessageCircle size={40} strokeWidth={1.8} />
                <b>陪我聊天</b>
                <small>按住说话，说什么都行</small>
              </Link>
              <Link to={`${BASE}/paper`} className="cp-tile" style={{ '--c': '#3370ff' } as CSSProperties}>
                <Newspaper size={34} strokeWidth={1.8} />
                <b>读报</b>
              </Link>
              <Link to={`${BASE}/operas`} className="cp-tile" style={{ '--c': '#c2255c' } as CSSProperties}>
                <Music size={34} strokeWidth={1.8} />
                <b>听戏</b>
              </Link>
              <Link to={`${BASE}/messages`} className="cp-tile wide" style={{ '--c': '#2f9e44' } as CSSProperties}>
                <Mail size={34} strokeWidth={1.8} />
                <b>子女留言</b>
                {data.unplayed > 0 && <em className="cp-badge">{data.unplayed} 条没听</em>}
              </Link>
            </div>
            {data.elders.length > 0 && (
              <>
                <h3 className="cp-h3">看看家里老人</h3>
                <div className="cp-list">
                  {data.elders.map((e) => (
                    <Link key={e.id} to={`${BASE}/family?e=${e.id}`} className="cp-row">
                      <HeartHandshake size={22} />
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
            <p className="cp-foot">陪伴聊天由 AI 生成，聊的内容只有您自己看得到；家里人只看到情绪好不好。</p>
          </>
        )}
      </div>
    </div>
  );
}
