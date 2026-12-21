import { BookOpen, CalendarCheck2, Mic, PenLine } from 'lucide-react';
import { type CSSProperties, useEffect, useRef, useState } from 'react';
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

// 跨路由持久化上一次选中的 Tab 索引，让每次切换都能从上一格丝滑弹簧滑到当前格
let lastTabIndex = -1;

/** 儿童模式 1:1 苹果底部 4-Tab 固定导航栏（带跨页持久化液态玻璃滑块 + 图标弹性回弹 + 方向感页面入场） */
export function KidsSwitch({ current }: { current: string }) {
  const activeIdx = Math.max(
    0,
    KIDS_SERVICES.findIndex((s) => s.dir === current),
  );
  const fromIdxRef = useRef(lastTabIndex >= 0 && lastTabIndex < KIDS_SERVICES.length ? lastTabIndex : activeIdx);
  const [visualIdx, setVisualIdx] = useState(fromIdxRef.current);
  const [settled, setSettled] = useState(fromIdxRef.current === activeIdx);

  useEffect(() => {
    const prev = fromIdxRef.current;
    lastTabIndex = activeIdx;
    if (prev === activeIdx) {
      setVisualIdx(activeIdx);
      setSettled(true);
      return;
    }
    // 下一帧启动真实弹簧滑行（从上一格滑到当前格）
    setVisualIdx(prev);
    setSettled(false);
    const raf1 = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setVisualIdx(activeIdx);
        setSettled(true);
        fromIdxRef.current = activeIdx;
      });
    });
    return () => cancelAnimationFrame(raf1);
  }, [activeIdx]);

  if (KIDS_SERVICES.length < 2) return null;

  return (
    <nav
      className="kw-tabbar"
      aria-label="切换学习服务"
      data-no-drawer
      style={{ '--kw-count': KIDS_SERVICES.length } as CSSProperties}
    >
      <div className="kw-tabbar-track">
        {/* iOS 26 液态玻璃滑动胶囊指示器 */}
        <span
          className={`kw-tabbar-pill${settled ? ' is-anim' : ''}`}
          aria-hidden="true"
          style={{
            transform: `translate3d(${visualIdx * 100}%, 0, 0)`,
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
