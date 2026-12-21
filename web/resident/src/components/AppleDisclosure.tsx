import { ChevronDown } from 'lucide-react';
import { type CSSProperties, type ReactNode, useState } from 'react';

export interface AppleDisclosureProps {
  title: ReactNode;
  subtitle?: ReactNode;
  badge?: ReactNode;
  icon?: ReactNode;
  /** 图标已自带底座（如 Emoji tile）时传 true，不再套灰底小方框 */
  rawIcon?: boolean;
  defaultOpen?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** 嵌套在另一张卡片内部时使用轻量紧凑态 */
  compact?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}

export function AppleDisclosure({
  title,
  subtitle,
  badge,
  icon,
  rawIcon = false,
  defaultOpen = false,
  open: controlled,
  onOpenChange,
  compact = false,
  className,
  style,
  children,
}: AppleDisclosureProps) {
  const [innerOpen, setInnerOpen] = useState(defaultOpen);
  const isOpen = controlled !== undefined ? controlled : innerOpen;
  const toggle = () => {
    const next = !isOpen;
    if (controlled === undefined) setInnerOpen(next);
    onOpenChange?.(next);
  };

  return (
    <section
      className={`ap-disc${isOpen ? ' is-open' : ''}${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`}
      style={style}
    >
      <button type="button" className="ap-disc-head" aria-expanded={isOpen} onClick={toggle}>
        {icon &&
          (rawIcon ? <span className="ap-disc-ic-raw">{icon}</span> : <span className="ap-disc-ic">{icon}</span>)}
        <span className="ap-disc-tx">
          <strong className="ap-disc-title">{title}</strong>
          {subtitle && <small className="ap-disc-sub">{subtitle}</small>}
        </span>
        {badge !== undefined && badge !== null && badge !== '' && <span className="ap-disc-badge">{badge}</span>}
        <span className="ap-disc-chev" aria-hidden="true">
          <ChevronDown size={compact ? 14 : 15} strokeWidth={2.3} />
        </span>
      </button>
      <div className="ap-disc-collapse" aria-hidden={!isOpen}>
        <div className="ap-disc-inner">
          <div className="ap-disc-body">{children}</div>
        </div>
      </div>
    </section>
  );
}
