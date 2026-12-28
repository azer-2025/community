import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';

export interface ChipOption<T extends string = string> {
  value: T;
  label: ReactNode;
  icon?: ReactNode;
  badge?: ReactNode;
}

/**
 * iOS 26 液态玻璃磁吸滑块标签组（Emil Kowalski Apple Design 共享元素弹性滑行）：
 * - 背后仅有一个实体高光虹彩液态玻璃滑块，点击任意项（支持单行横向与跨行 2D）都会带轻微弹性过冲丝滑飞移并自适应宽高。
 * - variant="track"：浅灰磨砂轨道 + 浮起虹彩液态玻璃滑块；variant="chips"：独立轻透柔灰胶囊 + 飞移玻璃滑块。
 * - fullWidth：等宽分段模式（适合 2~4 项顶部/页内分段 Tab）。
 */
export function AppleChipGroup<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  layout = 'wrap',
  variant = 'chips',
  fullWidth = false,
  className = '',
}: {
  options: readonly (ChipOption<T> | T)[];
  value: T;
  onChange: (next: T) => void;
  ariaLabel?: string;
  layout?: 'wrap' | 'scroll';
  variant?: 'chips' | 'track';
  fullWidth?: boolean;
  className?: string;
}) {
  const wrapRef = useRef<HTMLElement>(null);
  const btnMap = useRef(new Map<string, HTMLButtonElement>());
  const [rect, setRect] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const readyRef = useRef(false);
  const [animated, setAnimated] = useState(false);

  const normalized: ChipOption<T>[] = options.map((opt) =>
    typeof opt === 'string' ? { value: opt as T, label: opt } : opt,
  );
  const optCount = normalized.length;

  useLayoutEffect(() => {
    const measure = () => {
      if (optCount === 0) {
        setRect(null);
        return;
      }
      const btn = btnMap.current.get(value);
      if (!btn) {
        setRect(null);
        return;
      }
      setRect({
        x: btn.offsetLeft,
        y: btn.offsetTop,
        w: btn.offsetWidth,
        h: btn.offsetHeight,
      });
      if (!readyRef.current) {
        readyRef.current = true;
        requestAnimationFrame(() => setAnimated(true));
      }
    };
    measure();
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [value, optCount]);

  return (
    <section
      ref={wrapRef}
      className={`ap-chip-group${layout === 'scroll' ? ' is-scroll' : ''}${variant === 'track' ? ' is-track' : ''}${fullWidth ? ' is-full' : ''}${className ? ` ${className}` : ''}`}
      aria-label={ariaLabel}
      data-no-drawer
    >
      {rect && (
        <span
          className={`ap-chip-thumb${animated ? ' is-anim' : ''}`}
          aria-hidden="true"
          style={{
            width: rect.w,
            height: rect.h,
            transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
          }}
        />
      )}
      {normalized.map((opt) => {
        const on = opt.value === value;
        return (
          <button
            key={opt.value}
            ref={(node) => {
              if (node) btnMap.current.set(opt.value, node);
              else btnMap.current.delete(opt.value);
            }}
            type="button"
            aria-pressed={on}
            className={`ap-chip-item${on ? ' is-on' : ''}`}
            onClick={(e) => {
              onChange(opt.value);
              if (layout === 'scroll') {
                e.currentTarget.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
              }
            }}
          >
            {opt.icon && (
              <span className="ap-chip-ic" aria-hidden="true">
                {opt.icon}
              </span>
            )}
            <span>{opt.label}</span>
            {opt.badge !== undefined && opt.badge !== null && opt.badge !== '' && (
              <span className="ap-chip-badge">{opt.badge}</span>
            )}
          </button>
        );
      })}
    </section>
  );
}

/**
 * 同款 iOS 26 虹彩液态玻璃多选标签组：
 * 选中项呈现与 AppleChipGroup 滑块完全一致的纯白液态玻璃高光虹彩边与弹性微弹动效。
 */
export function AppleMultiChipGroup<T extends string>({
  options,
  values,
  onToggle,
  ariaLabel,
  layout = 'wrap',
  className = '',
}: {
  options: readonly (ChipOption<T> | T)[];
  values: readonly T[];
  onToggle: (val: T) => void;
  ariaLabel?: string;
  layout?: 'wrap' | 'scroll';
  className?: string;
}) {
  const normalized: ChipOption<T>[] = options.map((opt) =>
    typeof opt === 'string' ? { value: opt as T, label: opt } : opt,
  );
  const selected = new Set<string>(values);

  return (
    <section
      className={`ap-chip-group${layout === 'scroll' ? ' is-scroll' : ''}${className ? ` ${className}` : ''}`}
      aria-label={ariaLabel}
      data-no-drawer
    >
      {normalized.map((opt) => {
        const on = selected.has(opt.value);
        return (
          <button
            key={opt.value}
            type="button"
            aria-pressed={on}
            className={`ap-chip-item${on ? ' is-multi-on' : ''}`}
            onClick={() => onToggle(opt.value)}
          >
            {opt.icon && (
              <span className="ap-chip-ic" aria-hidden="true">
                {opt.icon}
              </span>
            )}
            <span>{opt.label}</span>
            {opt.badge !== undefined && opt.badge !== null && opt.badge !== '' && (
              <span className="ap-chip-badge">{opt.badge}</span>
            )}
          </button>
        );
      })}
    </section>
  );
}
