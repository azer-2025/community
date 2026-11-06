import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

export function Segmented<T extends string>({
  value,
  onChange,
  options,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: ReactNode }[];
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [thumb, setThumb] = useState<{ x: number; w: number } | null>(null);
  // 白色底块是一个单独的元素，量出选中按钮的位置后滑过去；按钮文字宽度变了（如带数量）也重新量
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = () => {
      const on = box.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!on) return setThumb(null);
      const next = { x: on.offsetLeft, w: on.offsetWidth };
      setThumb((t) => (t && t.x === next.x && t.w === next.w ? t : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    for (const b of box.children) ro.observe(b);
    return () => ro.disconnect();
  });
  return (
    <div className="seg" role="tablist" ref={ref}>
      {thumb && <i className="seg-thumb" style={{ width: thumb.w, transform: `translateX(${thumb.x}px)` }} />}
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          className={o.value === value ? 'on' : ''}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
