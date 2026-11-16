import {
  Cake,
  Camera,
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

/** 手艺分类的图标、颜色和 emoji（emoji 用在浅色圆角方块里，技能培训页先用；分类名称以后端 rules/opc.py 的 FIELDS 为准，这里只管长相） */
export const FIELD_LOOK: Record<string, { icon: LucideIcon; color: string; emoji: string }> = {
  repair: { icon: Wrench, color: '#3370ff', emoji: '🔧' },
  clean: { icon: SprayCan, color: '#14a3a3', emoji: '🧺' },
  craft: { icon: Cake, color: '#e2a400', emoji: '🧁' },
  edu: { icon: GraduationCap, color: '#20a35a', emoji: '✏️' },
  media: { icon: Camera, color: '#9b51e0', emoji: '📸' },
  tech: { icon: Smartphone, color: '#2d9cdb', emoji: '📱' },
  care: { icon: HeartHandshake, color: '#ef6c9c', emoji: '🩺' },
  consult: { icon: Stamp, color: '#ff7a45', emoji: '📋' },
  other: { icon: Sparkles, color: '#7a8699', emoji: '✨' },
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

/** 手艺人卡片：头像、招牌名（推荐的带小金标）、昵称和住哪、分类；简介、标签；分隔线下拿手的活和价钱，再一行帮过几次、有空的时间 */
export function StudioCard({ s, i, onOpen }: { s: Studio; i: number; onOpen: () => void }) {
  const { icon: Icon, color } = lookOf(s.field);
  const top = s.services[0];
  return (
    <button
      type="button"
      className="op-studio"
      style={{ ...tint(color), '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-studio-who">
        <Avatar person={s.owner} size={48} />
        <div>
          <h3>
            <span>{s.name}</span>
            {s.pinned && (
              <em className="op-studio-pin">
                <Star size={10} strokeWidth={2.6} fill="currentColor" />
                推荐
              </em>
            )}
          </h3>
          <small>
            {s.owner.nickname} · {s.owner.where}
          </small>
        </div>
        <span className="op-studio-field">
          <Icon size={13} strokeWidth={2.2} />
          {s.field_name}
        </span>
      </div>
      <p className="op-studio-intro">{s.intro}</p>
      {s.tags.length > 0 && (
        <div className="op-studio-tags">
          {s.tags.slice(0, 4).map((t) => (
            <span key={t}>{t}</span>
          ))}
        </div>
      )}
      <div className="op-studio-foot">
        {top && (
          <div className="op-studio-svc">
            <span>{top.name}</span>
            {top.price && <b>{top.price}</b>}
          </div>
        )}
        <div className="op-studio-meta">
          <span>
            帮过 <b>{s.done}</b> 次
          </span>
          {s.available && (
            <>
              <i />
              <span>{s.available}</span>
            </>
          )}
        </div>
      </div>
    </button>
  );
}
