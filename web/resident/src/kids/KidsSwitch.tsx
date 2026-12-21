import { BookOpen, CalendarCheck2, Mic, PenLine } from 'lucide-react';
import { type CSSProperties } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useKidsToken } from '../api/client';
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

const ROOT_TAB_RE = /^\/s\/(study|learning-plan|speaking|essay)\/?$/;

/**
 * 常驻挂载在 App 顶层的儿童模式 iOS 26 底部 4-Tab 液态玻璃导航栏：
 * 切页永不卸载重绘，零闪烁，液态玻璃滑块纯 GPU 弹簧直滑。
 */
export function KidsBottomTabBar() {
  const kidsToken = useKidsToken();
  const { pathname } = useLocation();
  if (!kidsToken || KIDS_SERVICES.length < 2) return null;

  const match = ROOT_TAB_RE.exec(pathname);
  if (!match) return null;

  const current = match[1];
  const activeIdx = Math.max(
    0,
    KIDS_SERVICES.findIndex((s) => s.dir === current),
  );

  return (
    <nav
      className="kw-tabbar"
      aria-label="切换学习服务"
      data-no-drawer
      style={{ '--kw-count': KIDS_SERVICES.length } as CSSProperties}
    >
      <div className="kw-tabbar-track">
        <span
          className="kw-tabbar-pill is-anim"
          aria-hidden="true"
          style={{
            transform: `translate3d(${activeIdx * 100}%, 0, 0)`,
          }}
        />
        {KIDS_SERVICES.map((s, idx) => {
          const active = idx === activeIdx;
          const meta = SERVICE_META[s.dir];
          const Icon = meta?.icon ?? BookOpen;
          return (
            <Link
              key={s.dir}
              to={s.path}
              replace
              className={`kw-tabbar-item${active ? ' is-active' : ''}`}
              aria-current={active ? 'page' : undefined}
            >
              <span className="kw-tabbar-ico" aria-hidden="true">
                <Icon size={20} strokeWidth={active ? 2.3 : 1.75} />
              </span>
              <span className="kw-tabbar-label">{meta?.label ?? s.name}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/** 保留导出占位：底栏已提升至 App 顶层常驻，避免各子页重复挂载导致切换闪烁 */
export function KidsSwitch(_props: { current: string }) {
  return null;
}
