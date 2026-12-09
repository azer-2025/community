import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Emoji } from '../components';
import { Hub } from '../services/community/Hub';
import CommunityHome from '../services/community/pages/Home';
import '../services/community/community.css';
import { useHome } from './DemoApp';
import { useToast } from './ui';

/**
 * 底部菜单「社区」（D-118、D-141）：帖子（照小红书）、附近（照大众点评）两个入口，和居民端 /s/community/ 是同一个 Hub。
 * 物业发的通知和活动（后台「通知与活动」，B 的功能）收成帖子栏最上面一条，点开看全部。
 */
export function Community() {
  const { home } = useHome();
  return (
    <div className="dm-page dm-tabpage dm-cm">
      <Hub
        tabs={['notes', 'nearby']}
        banner={home && home.notices.length > 0 ? <Notices notices={home.notices} /> : undefined}
        bottomGap={84}
      />
    </div>
  );
}

/** 底部菜单「OPC」（D-140、D-141）：从社区里单独拿出来的邻里互助，找人帮忙（需求广场）、接单赚钱（社区手艺人）、技能培训（接单培训课，D-144） */
export function Opc() {
  return (
    <div className="dm-page dm-tabpage dm-cm">
      <Hub tabs={['help', 'pros', 'train']} bottomGap={84} />
    </div>
  );
}

function Notices({ notices }: { notices: { id: number; kind: string; title: string }[] }) {
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const acts = notices.filter((n) => n.kind === 'activity');
  const first = notices.find((n) => n.kind !== 'activity') ?? notices[0];
  return (
    <div className={`dm-cm-notice${open ? ' open' : ''}`}>
      <button className="dm-cm-nhead" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Emoji e="📢" size={18} />
        <b>{first.title}</b>
        <span>
          {notices.length - acts.length} 条通知{acts.length > 0 && ` · ${acts.length} 场活动`}
        </span>
        <ChevronDown size={16} className="dm-cm-chev" />
      </button>
      {open && (
        <ul>
          {notices.map((n) => (
            <li key={n.id}>
              <Emoji e={n.kind === 'activity' ? '🎉' : '📢'} size={17} />
              <span>{n.title}</span>
              {n.kind === 'activity' && <button onClick={() => toast('演示版：活动报名还没接入')}>报名</button>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
