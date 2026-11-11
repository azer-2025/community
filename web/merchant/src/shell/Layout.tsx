import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';

/** 标签页（经营、技能、数据、我的）和二级页共用的大标题 */
export function LargeTitle({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <div className="dm-lt">
      <h1>{title}</h1>
      {right}
    </div>
  );
}

/**
 * 二级页外框：左上角返回、大标题；没有底部菜单，底下留白少一点。
 * overlay（详情面板）放在滚动区外面：放在里面会跟着列表一起滚走，滚过一段再打开，面板和遮罩就盖不到屏幕底部。
 */
export function SubPage({
  title,
  back,
  children,
  overlay,
  gray,
}: {
  title: string;
  back: () => void;
  children: ReactNode;
  overlay?: ReactNode;
  /** 浅灰底（iOS 分组页那种），白卡片在上面更显眼 */
  gray?: boolean;
}) {
  return (
    <div className={`dm-page${gray ? ' dm-gray' : ''}`}>
      <div className="dm-edge" />
      <div className="dm-top">
        <button className="dm-cb dm-glass" aria-label="返回" onClick={back}>
          <ChevronLeft size={26} strokeWidth={1.8} />
        </button>
      </div>
      <div className="dm-pscroll dm-sub">
        <LargeTitle title={title} />
        {children}
      </div>
      {overlay}
    </div>
  );
}
