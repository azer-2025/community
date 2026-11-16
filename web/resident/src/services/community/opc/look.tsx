import { Star } from 'lucide-react';
import type { CSSProperties } from 'react';
import { Emoji } from '../../../components';
import type { Studio } from '../opc-api';

/** 手艺分类的颜色和 emoji（emoji 裸用或放进浅色圆角方块；分类名称以后端 rules/opc.py 的 FIELDS 为准，这里只管长相） */
export const FIELD_LOOK: Record<string, { color: string; emoji: string }> = {
  repair: { color: '#3370ff', emoji: '🔧' },
  clean: { color: '#14a3a3', emoji: '🧺' },
  craft: { color: '#e2a400', emoji: '🧁' },
  edu: { color: '#20a35a', emoji: '✏️' },
  media: { color: '#9b51e0', emoji: '📸' },
  tech: { color: '#2d9cdb', emoji: '📱' },
  care: { color: '#ef6c9c', emoji: '🩺' },
  consult: { color: '#ff7a45', emoji: '📋' },
  other: { color: '#7a8699', emoji: '✨' },
};
export const lookOf = (field: string) => FIELD_LOOK[field] ?? FIELD_LOOK.other;
export const tint = (color: string) => ({ '--c': color }) as CSSProperties;

/**
 * 手艺人的头像：分类 emoji 放在分类色的浅色圆角方块里（不用名字首字的彩色圆，手艺人看的是会什么活）。
 * card 给白底方块，用在彩色头图上。
 */
export function StudioMark({ field, size, card }: { field: string; size: number; card?: boolean }) {
  const { color, emoji } = lookOf(field);
  return (
    <Emoji e={emoji} size={Math.round(size * 0.52)} tile={size} color={card ? '#fff' : color} className="op-mark" />
  );
}

/** 社区推荐的角标 */
export function PinnedMark() {
  return (
    <span className="op-pinned">
      <Star size={11} strokeWidth={2.6} fill="currentColor" />
      推荐
    </span>
  );
}

/** 手艺人卡片：分类 emoji 方块、招牌名（推荐的带小金标）、昵称和住哪、分类；简介、标签；分隔线下拿手的活和价钱，再一行帮过几次、有空的时间 */
export function StudioCard({ s, i, onOpen }: { s: Studio; i: number; onOpen: () => void }) {
  const { color } = lookOf(s.field);
  const top = s.services[0];
  return (
    <button
      type="button"
      className="op-studio"
      style={{ ...tint(color), '--i': Math.min(i, 8) } as CSSProperties}
      onClick={onOpen}
    >
      <div className="op-studio-who">
        <StudioMark field={s.field} size={52} />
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
        <span className="op-studio-field">{s.field_name}</span>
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
