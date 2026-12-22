import { ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { BASE, getHome, type Home as HomeData } from '../api';
import { Emo, KIND_LOOK, lookOf, SK_KEYS, tint } from '../parts';
import { ActivityCard, ActivityCardsSkeleton } from './Volunteer';

const ENTRIES = [
  { to: 'report', emoji: '📸', color: '#ff8a3d', name: '随手拍', sub: '公共区域有问题' },
  { to: 'notices', emoji: '📢', color: '#3370ff', name: '社区公告', sub: '通知和活动' },
  { to: 'policy', emoji: '💬', color: '#a2653a', name: '政策问答', sub: '一句话问补贴' },
  { to: 'volunteer', emoji: '🙋', color: '#ff3b30', name: '志愿服务', sub: '出份力记时长' },
];

/** 社区治理首页：暖色头卡（我报的事、志愿时长）、四个入口、最新两条公告、正在招募的志愿活动。 */
export default function Home() {
  const [home, reload, error] = useLoad(getHome, [], true);
  return (
    <div className="r-page gv-page">
      <NavBar title="社区治理" />
      <div className="r-scroll gv-scroll">
        <Hero home={home} />
        <nav className="gv-entries">
          {ENTRIES.map((e, i) => (
            <Link
              key={e.to}
              to={`${BASE}/${e.to}`}
              className="gv-entry"
              style={{ ...tint(e.color), '--i': i } as CSSProperties}
            >
              <Emoji e={e.emoji} size={26} tile={50} color={e.color} />
              <b>{e.name}</b>
              <small>{e.sub}</small>
            </Link>
          ))}
        </nav>
        {error ? (
          <ErrorState message={error} onRetry={reload} />
        ) : (
          <>
            <div className="gv-sec-h">
              <h2>最新公告</h2>
              <Link to={`${BASE}/notices`}>
                全部
                <ChevronRight size={15} />
              </Link>
            </div>
            {!home ? (
              <NoticeRowsSkeleton n={2} />
            ) : home.notices.length === 0 ? (
              <p className="gv-empty">最近没有公告</p>
            ) : (
              <div className="gv-card gv-list">
                {home.notices.map((n) => (
                  <Link key={n.id} to={`${BASE}/notices/${n.id}`} className="gv-row">
                    <Emoji e={n.pinned ? '📌' : '📢'} size={20} tile={40} color={n.pinned ? '#ff3b30' : '#3370ff'} />
                    <span className="gv-row-main">
                      <b>
                        {n.pinned && <em className="gv-tag red">置顶</em>}
                        {n.new && <em className="gv-tag orange">新</em>}
                        {n.title}
                      </b>
                      <small>{n.summary || '点开看详情'}</small>
                    </span>
                    <ChevronRight className="gv-chev" size={18} />
                  </Link>
                ))}
              </div>
            )}

            <div className="gv-sec-h">
              <h2>正在招募志愿者</h2>
              <Link to={`${BASE}/volunteer`}>
                全部
                <ChevronRight size={15} />
              </Link>
            </div>
            {!home ? (
              <ActivityCardsSkeleton n={2} />
            ) : home.volunteers.length === 0 ? (
              <p className="gv-empty">这几天没有在招募的活动，有了会发公告</p>
            ) : (
              <div className="gv-stack">
                {home.volunteers.map((a, i) => (
                  <ActivityCard key={a.id} a={a} i={i} />
                ))}
              </div>
            )}
            <div className="gv-end">有事找社区，就在这里说一声</div>
          </>
        )}
      </div>
    </div>
  );
}

function Hero({ home }: { home?: HomeData }) {
  return (
    <section className="gv-hero">
      <div className="gv-hero-tx">
        <h2>
          小区的事
          <br />
          大家一起管
        </h2>
        <p>路灯坏了、井盖松了随手拍；有政策不懂问一句；有空来当志愿者</p>
        <div className="gv-hero-nums">
          {home ? (
            <>
              <Link to={`${BASE}/report?tab=mine`}>
                <b>{home.reports_open}</b> 件我报的在办
              </Link>
              <Link to={`${BASE}/volunteer?tab=mine`}>
                <b>{home.volunteer_hours}</b> 小时志愿
              </Link>
            </>
          ) : (
            <Sk w={180} h={18} r={6} />
          )}
        </div>
      </div>
      <div className="gv-hero-art" aria-hidden>
        <Emo e="🏘️" className="a1" />
        <Emo e="📸" className="a2" />
        <Emo e={lookOf(KIND_LOOK, 'elder').emoji} className="a3" />
        <Emo e="📢" className="a4" />
      </div>
    </section>
  );
}

/** 公告行的骨架：左边方块、标题一行、摘要一行 */
export function NoticeRowsSkeleton({ n }: { n: number }) {
  return (
    <Skeleton className="gv-card gv-list">
      {SK_KEYS.slice(0, n).map((k, i) => (
        <div key={k} className="gv-row">
          <Sk w={40} h={40} r={12} />
          <span className="gv-row-main">
            <SkText widths={[i % 2 ? '66%' : '82%', '90%']} size={14} gap={8} />
          </span>
        </div>
      ))}
    </Skeleton>
  );
}
