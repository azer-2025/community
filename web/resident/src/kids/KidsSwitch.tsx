import { BookOpen, CalendarCheck2, Mic, PenLine } from 'lucide-react';
import { Link } from 'react-router-dom';
import { SERVICES } from '../services';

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

/** 儿童模式 4 格均分液态玻璃分段切换条：一屏完整显示，无右侧裁切 */
export function KidsSwitch({ current }: { current: string }) {
  if (KIDS_SERVICES.length < 2) return null;
  return (
    <nav className="kw-switch" aria-label="切换学习服务" data-no-drawer>
      {KIDS_SERVICES.map((s) => {
        const active = s.dir === current;
        const meta = SERVICE_META[s.dir];
        const Icon = meta?.icon ?? BookOpen;
        return (
          <Link
            key={s.dir}
            to={s.path}
            className={`kw-switch-item${active ? ' is-active' : ''}`}
            aria-current={active ? 'page' : undefined}
          >
            <Icon size={15} strokeWidth={active ? 2.3 : 1.9} aria-hidden="true" />
            <span>{meta?.label ?? s.name}</span>
          </Link>
        );
      })}
    </nav>
  );
}
