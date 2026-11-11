import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useHome } from './DemoApp';
import { LargeTitle } from './Layout';
import { SKILLS, type Skill } from './skills';
import { tone, useToast } from './ui';

const BUILTIN = SKILLS.filter((s) => !s.vendor);
const VENDORS = SKILLS.filter((s) => s.vendor);

/**
 * 技能：像装技能包一样，居民自己决定管家能干什么。
 * 内置技能直接开关；第三方服务（高德、美团……）开之前先说清会用到哪些信息，同意了才开。
 * 关掉的技能首页不出快捷按钮（Chat.tsx 的 Composer 按 skills 过滤）。
 */
export function Skills() {
  const { skills } = useHome();
  const onCount = SKILLS.filter((s) => skills[s.id]).length;
  const vendorOn = VENDORS.filter((s) => skills[s.id]).length;
  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle title="技能" />
        <div className="dm-skh">
          <div className="dm-skh-n">
            <b key={onCount}>{onCount}</b>
            <span>个技能开着</span>
          </div>
          <p>
            内置 {onCount - vendorOn} 个，第三方 {vendorOn} 个。关掉的技能管家不会再用，首页也不出它的快捷按钮。
          </p>
        </div>

        <div className="dm-sec">
          <b>管家技能</b>
        </div>
        <div className="dm-sks">
          {BUILTIN.map((s) => (
            <SkillCard key={s.id} s={s} />
          ))}
        </div>

        <div className="dm-sec">
          <b>第三方服务</b>
          <span>开启前要你授权</span>
        </div>
        <div className="dm-sks">
          {VENDORS.map((s) => (
            <SkillCard key={s.id} s={s} />
          ))}
        </div>
        <p className="dm-svs-end">演示版：第三方服务还没真的接入，开关只存在这台手机上</p>
      </div>
    </div>
  );
}

function SkillCard({ s }: { s: Skill }) {
  const { skills, setSkill } = useHome();
  const toast = useToast();
  const on = skills[s.id];
  /** 第三方服务点了开关，先展开授权说明，同意了才开 */
  const [asking, setAsking] = useState(false);

  const flip = () => {
    if (on) {
      setSkill(s.id, false);
      toast(`已关闭${s.name}`);
    } else if (s.vendor) setAsking(true);
    else {
      setSkill(s.id, true);
      toast(`已开启${s.name}`);
    }
  };
  const agree = () => {
    setAsking(false);
    setSkill(s.id, true);
    toast(`已授权并开启${s.name}`);
  };

  return (
    <div className={`dm-sk${on ? ' on' : ''}${asking ? ' asking' : ''}`}>
      <button className="dm-sk-row" onClick={flip} aria-pressed={on}>
        <span className="dm-sk-i dm-c" style={tone(s.color)}>
          <s.icon size={22} strokeWidth={1.7} />
        </span>
        <span className="dm-sk-t">
          <b>
            {s.name}
            {s.vendor && on && (
              <em>
                <ShieldCheck size={12} strokeWidth={2.2} />
                已授权
              </em>
            )}
          </b>
          <small>{s.desc}</small>
        </span>
        <span className={`dm-sw${on ? ' on' : ''}`} />
      </button>
      <div className="dm-sk-asks">
        {s.asks.map((a) => (
          <span key={a}>“{a}”</span>
        ))}
      </div>
      {s.vendor && (
        <div className="dm-sk-auth" inert={!asking}>
          <div>
            <p>
              开启后，澍智管家会把你的问题转给{s.name}，用到<b>{s.vendor.uses}</b>。随时可以在这里关掉。
            </p>
            <div className="dm-two">
              <button className="dm-btn dm-btn-l" onClick={() => setAsking(false)}>
                先不开
              </button>
              <button className="dm-btn dm-btn-blue" onClick={agree}>
                同意并开启
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
