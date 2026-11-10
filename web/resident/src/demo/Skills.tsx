import {
  BrushCleaning,
  Camera,
  ChevronRight,
  Droplets,
  FileSearch,
  HandCoins,
  Images,
  Map as MapIcon,
  Package,
  Receipt,
  ScrollText,
  Users,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { LargeTitle } from './Layout';
import { SUGGESTIONS } from './script';
import { TONE, tone, useToast } from './ui';

/** 技能图标和颜色：键和 script.ts 里 SUGGESTIONS 的 icon 一一对应 */
const LOOK = {
  camera: { icon: Camera, color: TONE.orange },
  package: { icon: Package, color: TONE.brown },
  broom: { icon: BrushCleaning, color: TONE.teal },
  coins: { icon: HandCoins, color: TONE.yellow },
  images: { icon: Images, color: TONE.pink },
  water: { icon: Droplets, color: TONE.blue },
  users: { icon: Users, color: TONE.green },
};

/** 二期打算加的技能，点了说清楚还没上线 */
const SOON = [
  { name: '账单解读', desc: '看懂水电燃气账单哪里多了', icon: Receipt, color: TONE.green },
  { name: '合同审阅', desc: '租房、装修合同里的坑', icon: FileSearch, color: TONE.indigo },
  { name: '出行规划', desc: '周末带老人孩子去哪儿', icon: MapIcon, color: TONE.blue },
  { name: '办事指南', desc: '社保、户籍、证件去哪办', icon: ScrollText, color: TONE.purple },
];

/**
 * 技能：澍智管家会办的事。点一下回到首页，替居民把那句话说出去（Chat.tsx 读路由 state 里的 say）。
 * 和服务页的区别：服务是一个个页面，技能是在对话里一句话办完。
 */
export function Skills() {
  const nav = useNavigate();
  const toast = useToast();
  return (
    <div className="dm-page dm-tabpage">
      <div className="dm-pscroll">
        <LargeTitle title="技能" />
        <p className="dm-lead">澍智管家会办的事，点一下就在首页对话里办</p>
        <div className="dm-sec">
          <b>能直接用</b>
          <span>{SUGGESTIONS.length} 个</span>
        </div>
        <div className="dm-group">
          {SUGGESTIONS.map((q) => {
            const look = LOOK[q.icon];
            return (
              <button key={q.label} className="dm-row" onClick={() => nav('/demo/', { state: { say: q.text } })}>
                <span className="dm-tile dm-c" style={tone(look.color)}>
                  <look.icon size={18} />
                </span>
                <span className="dm-tx">
                  <b>{q.label}</b>
                  <small>{q.desc}</small>
                </span>
                <ChevronRight size={16} className="dm-chev" />
              </button>
            );
          })}
        </div>
        <div className="dm-sec">
          <b>即将上线</b>
        </div>
        <div className="dm-group">
          {SOON.map((s) => (
            <button key={s.name} className="dm-row dm-row-soon" onClick={() => toast(`${s.name}即将上线`)}>
              <span className="dm-tile">
                <s.icon size={18} />
              </span>
              <span className="dm-tx">
                <b>{s.name}</b>
                <small>{s.desc}</small>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
