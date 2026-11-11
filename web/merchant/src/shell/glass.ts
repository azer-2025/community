import { useEffect } from 'react';

/**
 * 玻璃圆按钮（.dm-cb）按住时的「水」感，照 iOS 26 / ChatGPT 的液态玻璃按钮：
 * 按下立刻鼓起来、变亮，高光跟着手指走；按住拖动时按钮被手指往那边拉长一点（有阻尼，拉不远），
 * 松手弹回原样。只改 CSS 变量和一个 class，动画全在 demo.css 的 .dm-cb.press 里（transform、opacity，走合成层）。
 *
 * 用事件委托挂在 document 上：页面里所有 .dm-cb 自动生效，不用每个按钮各写一遍。
 */

/** 最多被拉出去几 px；越拉越费劲（橡皮筋） */
const PULL_MAX = 7;
const rubber = (d: number) => (PULL_MAX * d) / (Math.abs(d) + 40);

export function useGlassPress() {
  useEffect(() => {
    let el: HTMLElement | null = null;
    let box = { x: 0, y: 0, w: 1, h: 1 };
    let id = -1;

    const follow = (e: PointerEvent) => {
      if (!el) return;
      const dx = e.clientX - box.x;
      const dy = e.clientY - box.y;
      // 高光位置：手指在按钮里的位置（拖出按钮也夹在边上）
      const gx = Math.min(100, Math.max(0, 50 + (dx / box.w) * 100));
      const gy = Math.min(100, Math.max(0, 50 + (dy / box.h) * 100));
      el.style.setProperty('--gx', `${gx}%`);
      el.style.setProperty('--gy', `${gy}%`);
      el.style.setProperty('--tx', `${rubber(dx)}px`);
      el.style.setProperty('--ty', `${rubber(dy)}px`);
      // 往哪边拉，哪个方向就略长一点，另一个方向略扁（水滴被拉的样子）
      const sx = 1 + Math.min(0.08, Math.abs(rubber(dx)) / 90) - Math.min(0.04, Math.abs(rubber(dy)) / 180);
      const sy = 1 + Math.min(0.08, Math.abs(rubber(dy)) / 90) - Math.min(0.04, Math.abs(rubber(dx)) / 180);
      el.style.setProperty('--sx', sx.toFixed(3));
      el.style.setProperty('--sy', sy.toFixed(3));
    };
    const release = () => {
      if (!el) return;
      el.classList.remove('press');
      for (const v of ['--tx', '--ty', '--sx', '--sy']) el.style.removeProperty(v);
      el = null;
      id = -1;
    };
    const down = (e: PointerEvent) => {
      const target = (e.target as HTMLElement).closest<HTMLElement>('.dm-cb');
      if (!target || e.button > 0) return;
      release();
      el = target;
      id = e.pointerId;
      const r = target.getBoundingClientRect();
      box = { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
      target.classList.add('press');
      follow(e);
    };
    const move = (e: PointerEvent) => e.pointerId === id && follow(e);
    const up = (e: PointerEvent) => e.pointerId === id && release();

    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointermove', move, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    return () => {
      release();
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointermove', move, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
    };
  }, []);
}
