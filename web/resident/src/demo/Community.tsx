import { CalendarHeart, ChevronRight, HandHeart, Megaphone, Tag, UsersRound } from 'lucide-react';
import { useHome } from './DemoApp';
import { LargeTitle } from './Layout';
import { TONE, tone, useToast } from './ui';

/** 邻里板块二期才做，先占位、点了说清楚 */
const NEIGHBORS = [
  { name: '邻里闲置', icon: Tag, color: TONE.yellow },
  { name: '邻里互助', icon: HandHeart, color: TONE.pink },
  { name: '兴趣圈子', icon: UsersRound, color: TONE.purple },
];

/** 社区：物业发的活动和通知（后台「通知与活动」发布，B 的功能），加上二期的邻里板块 */
export function Community() {
  const { home } = useHome();
  const toast = useToast();
  const activities = home?.notices.filter((n) => n.kind === 'activity') ?? [];
  const notices = home?.notices.filter((n) => n.kind !== 'activity') ?? [];
  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle title="社区" />
        <div className="dm-sec">
          <b>社区活动</b>
          {home && <span>{activities.length} 场</span>}
        </div>
        {!home && <i className="sk dm-act-sk" />}
        {home && activities.length === 0 && <div className="dm-empty">最近没有活动</div>}
        <div className="dm-acts">
          {activities.map((a) => (
            <div key={a.id} className="dm-act">
              <span className="dm-act-i">
                <CalendarHeart size={22} strokeWidth={1.7} />
              </span>
              <b>{a.title}</b>
              <button className="dm-btn dm-btn-blue" onClick={() => toast('演示版：活动报名还没接入')}>
                我要报名
              </button>
            </div>
          ))}
        </div>
        <div className="dm-sec">
          <b>通知公告</b>
          {home && <span>{notices.length} 条</span>}
        </div>
        <div className="dm-group">
          {!home && <i className="sk dm-row-sk" />}
          {home && notices.length === 0 && <div className="dm-row">没有新通知</div>}
          {notices.map((n) => (
            <button key={n.id} className="dm-row" onClick={() => toast('演示版：通知详情还没接入')}>
              <span className="dm-tile dm-c" style={tone(TONE.red)}>
                <Megaphone size={18} />
              </span>
              <span className="dm-tx">
                <b>{n.title}</b>
                <small>物业通知</small>
              </span>
              <ChevronRight size={16} className="dm-chev" />
            </button>
          ))}
        </div>
        <div className="dm-sec">
          <b>邻里</b>
          <span>即将上线</span>
        </div>
        <div className="dm-nbs">
          {NEIGHBORS.map((s) => (
            <button key={s.name} className="dm-sv soon" onClick={() => toast(`${s.name}即将上线`)}>
              <span className="dm-sv-i dm-c" style={tone(s.color)}>
                <s.icon size={23} strokeWidth={1.7} />
              </span>
              {s.name}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
