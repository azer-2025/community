import {
  Cake,
  Camera,
  Clock3,
  GraduationCap,
  HeartHandshake,
  type LucideIcon,
  Smartphone,
  Sparkles,
  SprayCan,
  Stamp,
  Star,
  Wrench,
} from 'lucide-react';
import type { CSSProperties } from 'react';
import type { Studio } from '../opc-api';
import { Avatar } from '../ui';

/** 手艺分类的图标和颜色（分类名称以后端 rules/opc.py 的 FIELDS 为准，这里只管长相） */
export const FIELD_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  repair: { icon: Wrench, color: '#3370ff' },
  clean: { icon: SprayCan, color: '#14a3a3' },
  craft: { icon: Cake, color: '#e2a400' },
  edu: { icon: GraduationCap, color: '#20a35a' },
  media: { icon: Camera, color: '#9b51e0' },
  tech: { icon: Smartphone, color: '#2d9cdb' },
  care: { icon: HeartHandshake, color: '#ef6c9c' },
  consult: { icon: Stamp, color: '#ff7a45' },
  other: { icon: Sparkles, color: '#7a8699' },
};
export const lookOf = (field: string) => FIELD_LOOK[field] ?? FIELD_LOOK.other;
export const tint = (color: string) => ({ '--c': color }) as CSSProperties;

/** 社区推荐的角标 */
export function PinnedMark() {
  return (
    <span className="op-pinned">
      <Star size={11} strokeWidth={2.6} fill="currentColor" />
      推荐
    </span>
  );
}

/** 手艺人卡片：分类色带 + 头像 + 招牌名 + 标签 + 拿手的活 + 帮过几次、有空的时间。推荐的带「推荐」角标 */
export function StudioCard({ s, i, onOpen }: { s: Studio; i: number; onOpen: () => void }) {
  const { icon: Icon, color } = lookOf(s.field);
  const top = s.services[0];
  return (
    <button
      type="button"
      className={`op-studio${s.pinned ? ' pinned' : ''}`}
      style={{ ...tint(color), '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-studio-band">
        <span className="op-field">
          <Icon size={13} strokeWidth={2.2} />
          {s.field_name}
        </span>
        {s.pinned && <PinnedMark />}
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
        <p className="op-studio-intro">{s.intro}</p>
        {s.tags.length > 0 && (
          <div className="op-tags">
            {s.tags.slice(0, 4).map((t) => (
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
            帮过 <b>{s.done}</b> 次
          </span>
          {s.available && (
            <>
              <i />
              <span className="op-avail">
                <Clock3 size={12} />
                {s.available}
              </span>
            </>
          )}
        </div>
      </div>
    </button>
  );
}
