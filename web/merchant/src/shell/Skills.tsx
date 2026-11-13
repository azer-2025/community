import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { useHome } from './home';
import { LargeTitle } from './Layout';
import { SKILLS, type Skill } from './skillset';
import { tone, useToast } from './ui';

const BUILTIN = SKILLS.filter((s) => !s.vendor);
const VENDORS = SKILLS.filter((s) => s.vendor);

/**
 * 技能：和居民端一样像装技能包，店长自己决定 AI 店长能干什么。
 * 内置技能直接开关；第三方平台（美团收银、饿了么……）开之前先说清会用到哪些信息，同意了才开；
 * 平台还没开放接口，开了以后卡片上写怎么从平台导出账单，点「去导入」到销售数据上传。
 * 关掉的技能首页不出快捷按钮（Chat.tsx 的 Composer 按 skills 过滤）。
 */
export function Skills() {
  const { skills, owner } = useHome();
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
            内置 {onCount - vendorOn} 个，第三方 {vendorOn} 个。关掉的技能 AI 店长不会再用，首页也不出它的快捷按钮。
          </p>
        </div>

        <div className="dm-sec">
          <b>店长技能</b>
        </div>
        <div className="dm-sks">
          {BUILTIN.map((s) => (
            <SkillCard key={s.id} s={s} />
          ))}
        </div>

        <div className="dm-sec">
          <b>第三方平台</b>
          <span>开启前要你授权</span>
        </div>
        <div className="dm-sks">
          {VENDORS.map((s) => (
            <SkillCard key={s.id} s={s} />
          ))}
        </div>
        <p className="dm-svs-end">
          {owner ? '开关存在账号上，店员也按这里的开关用。' : '技能由店长开关，你这里只能看。'}
        </p>
      </div>
    </div>
  );
}

function SkillCard({ s }: { s: Skill }) {
  const { skills, setSkill, owner } = useHome();
  const toast = useToast();
  const nav = useNavigate();
  const on = skills[s.id];
  const [asking, setAsking] = useState(false);

  const save = (want: boolean, done: string) =>
    setSkill(s.id, want).then(
      () => toast(done),
      (e: unknown) => toast(e instanceof ApiError ? e.message : '没存上，稍后再试'),
    );
  const flip = () => {
    if (!owner) toast('技能由店长开关');
    else if (on) save(false, `已关闭${s.name}`);
    else if (s.vendor) setAsking(true);
    else save(true, `已开启${s.name}`);
  };
  const agree = () => {
    setAsking(false);
    save(true, `已授权并开启${s.name}`);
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
      {s.vendor && on && (
        <div className="dm-sk-how">
          <p>{s.vendor.howto}</p>
          {owner && (
            <button className="dm-btn dm-btn-s" onClick={() => nav('/sales')}>
              去导入
            </button>
          )}
        </div>
      )}
      {s.vendor && (
        <div className="dm-sk-auth" inert={!asking}>
          <div>
            <p>
              开启后，AI 店长会从{s.name}读取<b>{s.vendor.uses}</b>。随时可以在这里关掉。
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
