import { X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { StudioPhoto } from '../opc-api';

/**
 * 看大图（D-149）：黑底全屏，左右滑一张张看（scroll-snap，手机原生手感），顶上「第几张 / 共几张」和关闭；
 * 点图片外面或右上角关闭。先显示已经缓存的缩略图垫底，大图到了盖上去，网慢也不会白屏。
 */
export function Viewer({ photos, start, onClose }: { photos: StudioPhoto[]; start: number; onClose: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(start);
  useLayoutEffect(() => {
    const el = strip.current;
    if (el) el.scrollLeft = start * el.clientWidth;
  }, [start]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="op-viewer" role="dialog" aria-modal aria-label="看大图">
      <div className="op-viewer-top">
        <span>
          {at + 1} / {photos.length}
        </span>
        <button type="button" aria-label="关闭大图" onClick={onClose}>
          <X size={22} />
        </button>
      </div>
      <div
        ref={strip}
        className="op-viewer-strip"
        onScroll={(e) => {
          const el = e.currentTarget;
          setAt(Math.round(el.scrollLeft / el.clientWidth));
        }}
      >
        {photos.map((p, i) => (
          // biome-ignore lint/a11y/useKeyWithClickEvents: 点空白处关闭是手势补充，关闭按钮和 Esc 键都能关
          // biome-ignore lint/a11y/noStaticElementInteractions: 同上
          <div key={p.id} className="op-viewer-slide" onClick={(e) => e.target === e.currentTarget && onClose()}>
            <img
              src={p.url}
              alt={`第 ${i + 1} 张`}
              style={{ aspectRatio: `${p.width} / ${p.height}`, backgroundImage: `url(${p.thumb})` }}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
