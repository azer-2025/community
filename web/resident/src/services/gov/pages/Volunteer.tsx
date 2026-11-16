import { Check, ChevronRight } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Emoji, ErrorState, NavBar, Sk, Skeleton, SkText, useLoad } from '../../../components';
import { type Activity, BASE, getActivities, type MyVolunteer, myVolunteer } from '../api';
import { BADGE_EMOJI, Emo, KIND_LOOK, lookOf, Seg, SK_KEYS, timeParts, tint, whenText } from '../parts';

type Tab = 'open' | 'mine';

/** 志愿服务：「招募中」的活动（时间、地点、要几人、已报几人、几小时）；「我的志愿」累计时长、等级、徽章、参加记录。 */
export default function Volunteer() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = params.get('tab') === 'mine' ? 'mine' : 'open';
  return (
    <div className="r-page gv-page">
      <NavBar title="志愿服务" />
      <div className="r-scroll gv-scroll">
        <div className="gv-seg-wrap">
          <Seg<Tab>
            value={tab}
            onChange={(t) => setParams(t === 'open' ? {} : { tab: t }, { replace: true })}
            items={[
              ['open', '招募中'],
              ['mine', '我的志愿'],
            ]}
          />
        </div>
        {tab === 'open' ? <OpenList /> : <Mine />}
      </div>
    </div>
  );
}

function OpenList() {
  const [rows, reload, error] = useLoad(() => getActivities('open'));
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!rows) return <ActivityCardsSkeleton n={3} />;
  if (rows.length === 0) return <p className="gv-empty">这几天没有在招募的活动，有了会发公告</p>;
  return (
    <>
      <div className="gv-stack">
        {rows.map((a, i) => (
          <ActivityCard key={a.id} a={a} i={i} />
        ))}
      </div>
      <div className="gv-end">活动结束后自动记志愿时长</div>
    </>
  );
}

/** 活动卡：左边类别 emoji 方块；活动名、哪天几点、在哪；底下名额进度条和能得几小时 */
export function ActivityCard({ a, i }: { a: Activity; i: number }) {
  const look = lookOf(KIND_LOOK, a.kind);
  const pct = a.need ? Math.min(100, Math.round((a.signed / a.need) * 100)) : 0;
  const off = !a.mine && a.state !== 'open';
  return (
    <Link
      to={`${BASE}/volunteer/${a.id}`}
      className={`gv-vc${off ? ' off' : ''}`}
      style={{ ...tint(look.color), '--i': Math.min(i, 8) } as CSSProperties}
    >
      <div className="gv-vc-main">
        <Emoji e={look.emoji} size={26} tile={50} color={look.color} />
        <div>
          <h3>{a.title}</h3>
          <p>
            {whenText(a.start_at)}–{timeParts(a.end_at).time}
          </p>
          <p>📍 {a.place}</p>
        </div>
      </div>
      <div className="gv-vc-foot">
        {a.mine ? (
          <span className="gv-vc-mine">
            <Check size={12} strokeWidth={3} />
            我报了
          </span>
        ) : (
          <span className="gv-vc-seat">
            <i style={{ '--p': `${pct}%` } as CSSProperties} />
            <span className={a.state === 'open' && a.left <= 2 ? 'hot' : ''}>
              {a.state === 'full' ? '已报满' : `还要 ${a.left} 人 · 已报 ${a.signed}/${a.need}`}
            </span>
          </span>
        )}
        <b>+{a.hours} 小时</b>
      </div>
    </Link>
  );
}

/** 活动卡骨架：同一个外框——emoji 方块、活动名、时间、地点；底下进度条和时长 */
export function ActivityCardsSkeleton({ n }: { n: number }) {
  return (
    <Skeleton className="gv-stack">
      {SK_KEYS.slice(0, n).map((k, i) => (
        <div key={k} className="gv-vc">
          <div className="gv-vc-main">
            <Sk w={50} h={50} r={15} />
            <div style={{ flex: 1 }}>
              <SkText widths={[i === 1 ? '62%' : '78%', '70%', '46%']} size={14} gap={9} />
            </div>
          </div>
          <div className="gv-vc-foot">
            <Sk w={140} h={14} />
            <Sk w={56} h={18} r={6} />
          </div>
        </div>
      ))}
    </Skeleton>
  );
}

function Mine() {
  const [me, reload, error] = useLoad(myVolunteer);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!me) return <MineSkeleton />;
  return <MineBody me={me} />;
}

function MineBody({ me }: { me: MyVolunteer }) {
  const { level } = me;
  const pct = level.next ? Math.round(((me.hours - level.from) / (level.next.hours - level.from)) * 100) : 100;
  return (
    <>
      <section className="gv-vhero">
        <div className="gv-vhero-tx">
          <small>我的志愿时长</small>
          <div className="gv-vhero-num">
            <b>{me.hours}</b>
            <span>小时 · 参加 {me.times} 次</span>
          </div>
          <div className="gv-level">
            <em>{'⭐'.repeat(level.index) || '🌱'}</em>
            <span>{level.name}</span>
          </div>
          <div className="gv-level-bar">
            <i style={{ '--p': `${Math.max(4, Math.min(pct, 100))}%` } as CSSProperties} />
          </div>
          <small>
            {level.next ? `再做 ${level.next.left} 小时升「${level.next.name}」` : '已经是最高等级，谢谢您！'}
          </small>
        </div>
        <div className="gv-hero-art" aria-hidden>
          <Emo e="🙋" className="a1" />
          <Emo e="❤️" className="a2" />
          <Emo e="🏅" className="a4" />
        </div>
      </section>

      <div className="gv-sec-h">
        <h2>我的徽章</h2>
        <small>
          {me.badges.filter((b) => b.got).length}/{me.badges.length}
        </small>
      </div>
      <div className="gv-badges">
        {me.badges.map((b) => (
          <div key={b.key} className={`gv-badge${b.got ? ' got' : ''}`}>
            <span className="gv-badge-ic">{BADGE_EMOJI[b.key] ?? '🏅'}</span>
            <b>{b.name}</b>
            <small>{b.got ? '已获得' : `${b.have}/${b.times} 次`}</small>
          </div>
        ))}
      </div>

      {me.upcoming.length > 0 && (
        <>
          <div className="gv-sec-h">
            <h2>报了还没开始的</h2>
          </div>
          <div className="gv-stack">
            {me.upcoming.map((a, i) => (
              <ActivityCard key={a.id} a={a} i={i} />
            ))}
          </div>
        </>
      )}

      <div className="gv-sec-h">
        <h2>参加记录</h2>
      </div>
      {me.records.length === 0 ? (
        <p className="gv-empty">还没参加过，去「招募中」挑一个吧</p>
      ) : (
        <div className="gv-card gv-list">
          {me.records.map((r) => {
            const look = lookOf(KIND_LOOK, r.kind);
            const d = timeParts(r.start_at);
            return (
              <Link key={r.id} to={`${BASE}/volunteer/${r.id}`} className="gv-row">
                <Emoji e={look.emoji} size={20} tile={40} color={look.color} />
                <span className="gv-row-main">
                  <b>{r.title}</b>
                  <small>
                    {d.month}月{d.day}日 · {r.kind_name} · {r.place}
                  </small>
                </span>
                <span className="gv-row-hours">+{r.hours}h</span>
                <ChevronRight className="gv-chev" size={18} />
              </Link>
            );
          })}
        </div>
      )}
    </>
  );
}

/** 我的志愿骨架：时长头卡、六个徽章、两条记录 */
function MineSkeleton() {
  return (
    <Skeleton>
      <section className="gv-vhero">
        <div className="gv-vhero-tx">
          <Sk w={90} h={12} />
          <Sk w={150} h={36} r={8} style={{ marginTop: 10 }} />
          <Sk w={120} h={18} r={9} style={{ marginTop: 12 }} />
          <Sk w="100%" h={8} r={4} style={{ marginTop: 12 }} />
        </div>
      </section>
      <div className="gv-badges">
        {SK_KEYS.slice(0, 6).map((k) => (
          <div key={k} className="gv-badge">
            <Sk w={44} h={44} r={22} />
            <Sk w={56} h={12} />
          </div>
        ))}
      </div>
    </Skeleton>
  );
}
