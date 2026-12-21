import { BookOpen, CalendarCheck2, Mic, PenLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SERVICES } from '../services';
import './kids-profile.css';

const VISIBLE_KIDS_ORDER = ['study', 'learning-plan', 'speaking', 'essay'] as const;
const KIDS_SERVICES = VISIBLE_KIDS_ORDER.map((dir) => SERVICES.find((s) => s.dir === dir && s.kids)).filter(
  (s): s is (typeof SERVICES)[number] => Boolean(s),
);

const SERVICE_META: Record<string, { label: string; icon: typeof BookOpen }> = {
  study: { label: '成长伙伴', icon: BookOpen },
  'learning-plan': { label: '学习规划', icon: CalendarCheck2 },
  speaking: { label: '口语陪练', icon: Mic },
  essay: { label: '作文批改', icon: PenLine },
};

/** 儿童模式 1:1 苹果底部 4-Tab 固定导航栏（全局作用于成长伙伴 / 学习规划 / 口语陪练 / 作文批改） */
export function KidsSwitch({ current }: { current: string }) {
  if (KIDS_SERVICES.length < 2) return null;
  return (
    <nav className="kw-tabbar" aria-label="切换学习服务" data-no-drawer>
      {KIDS_SERVICES.map((s) => {
        const active = s.dir === current;
        const meta = SERVICE_META[s.dir];
        const Icon = meta?.icon ?? BookOpen;
        return (
          <Link
            key={s.dir}
            to={s.path}
            className={`kw-tabbar-item${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            <span className="kw-tabbar-ico" aria-hidden="true">
              <Icon size={21} strokeWidth={active ? 2.35 : 1.75} />
            </span>
            <span className="kw-tabbar-label">{meta?.label ?? s.name}</span>
          </Link>
        );
      })}
    </nav>
  );
}
