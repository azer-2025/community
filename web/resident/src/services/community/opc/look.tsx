import {
  Cake,
  Calculator,
  Camera,
  Code2,
  GraduationCap,
  type LucideIcon,
  Palette,
  PenLine,
  Sparkles,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Studio } from '../opc-api';
import { Avatar } from '../ui';

/** 主理人领域的图标和颜色（领域名称以后端 rules/opc.py 的 FIELDS 为准，这里只管长相） */
export const FIELD_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  design: { icon: Palette, color: '#ff7a45' },
  dev: { icon: Code2, color: '#3370ff' },
  media: { icon: Camera, color: '#9b51e0' },
  write: { icon: PenLine, color: '#ef6c9c' },
  edu: { icon: GraduationCap, color: '#20a35a' },
  craft: { icon: Cake, color: '#e2a400' },
  consult: { icon: Calculator, color: '#14a3a3' },
  other: { icon: Sparkles, color: '#7a8699' },
};
export const lookOf = (field: string) => FIELD_LOOK[field] ?? FIELD_LOOK.other;
export const tint = (color: string) => ({ '--c': color }) as CSSProperties;

/** 主理人卡片：领域色带 + 头像 + 工作室名 + 标签 + 招牌服务 + 完成单数。rail 是横着滑的窄卡，否则是列表里的宽卡 */
export function StudioCard({ s, i, rail, onOpen }: { s: Studio; i: number; rail?: boolean; onOpen: () => void }) {
  const { icon: Icon, color } = lookOf(s.field);
  const top = s.services[0];
  return (
    <button
      type="button"
      className={`op-studio${rail ? ' rail' : ''}`}
      style={{ ...tint(color), '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-studio-band">
        <span className="op-field">
          <Icon size={13} strokeWidth={2.2} />
          {s.field_name}
        </span>
        <Icon className="op-studio-mark" size={58} strokeWidth={1.2} aria-hidden />
      </div>
      <div className="op-studio-body">
        <div className="op-studio-who">
          <Avatar person={s.owner} size={40} />
          <div>
            <h3>{s.name}</h3>
            <small>
              {s.owner.nickname} · {s.owner.where}
            </small>
          </div>
        </div>
        {!rail && <p className="op-studio-intro">{s.intro}</p>}
        {s.tags.length > 0 && (
          <div className="op-tags">
            {s.tags.slice(0, rail ? 2 : 4).map((t) => (
              <span key={t}>{t}</span>
            ))}
          </div>
        )}
        {top && (
          <div className="op-studio-top">
            <span>{top.name}</span>
            {top.price && <b>{top.price}</b>}
          </div>
        )}
        <div className="op-studio-foot">
          <span>
            完成 <b>{s.done}</b> 单
          </span>
          <i />
          <span>入驻 {s.days} 天</span>
          {!rail && s.services.length > 1 && (
            <>
              <i />
              <span>{s.services.length} 项服务</span>
            </>
          )}
        </div>
      </div>
    </button>
  );
}
