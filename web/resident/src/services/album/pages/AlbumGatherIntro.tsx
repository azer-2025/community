import { ChevronLeft } from 'lucide-react';
import type { Photo } from '../api';
import { SharedRollHome } from './SharedRollStudio';
import './shared-roll.css';

/**
 * AI 相册全屏开屏页：1:1 复刻「共享胶卷 Shared Roll」旋转照片圆环开屏体验。
 * 支持拖拽旋转照片圆环、点击「打开胶卷 →」进入 5 屏完整交互（视角信封/沉浸浏览/3D明信片/三联胶片条），
 * 或点击「照片墙」直接进入相册库。
 */
export function AlbumGatherIntro({
  photos,
  total,
  members = [],
  house = '汉阳澍社区',
  onEnter,
  onBack,
}: {
  photos: Photo[];
  total: number;
  memberCount?: number;
  members?: string[];
  house?: string;
  onEnter: () => void;
  onBack?: () => void;
}) {
  return (
    <section
      className="sr-overlay is-intro"
      style={{ zIndex: 120, background: 'var(--card, #ffffff)', overflow: 'hidden' }}
      aria-label="共享胶卷开屏"
    >
      <header className="sr-topbar">
        {onBack ? (
          <button type="button" className="sr-icon-btn" aria-label="返回" onClick={onBack}>
            <ChevronLeft size={21} strokeWidth={2.2} />
          </button>
        ) : (
          <span />
        )}
        <span />
        <button
          type="button"
          className="sr-quick-pill"
          style={{ height: 34, padding: '0 13px', fontSize: 12.5 }}
          onClick={onEnter}
        >
          进入相册库 ›
        </button>
      </header>
      <div style={{ flex: 1, minHeight: 0, display: 'flex', alignItems: 'stretch', justifyContent: 'center' }}>
        <SharedRollHome
          photos={photos}
          totalCount={total}
          members={members}
          house={house}
          onOpenRoll={onEnter}
          onOpenWall={onEnter}
        />
      </div>
    </section>
  );
}
