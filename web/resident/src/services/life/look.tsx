import { Star } from 'lucide-react';
import { Emoji } from '../../components';

/** 品类的 emoji 图标和颜色（品类来自运营端 rules.SERVICES）；没列到的用通用图标 */
const LOOK: Record<string, { emoji: string; color: string }> = {
  家政保洁: { emoji: '🧹', color: '#0f9488' },
  家电维修: { emoji: '🔧', color: '#3370ff' },
  家电清洗: { emoji: '🧼', color: '#5b5bd6' },
  居家养老: { emoji: '👵', color: '#d46b08' },
  老年助餐: { emoji: '🍲', color: '#d46b08' },
  健康医疗: { emoji: '🩺', color: '#d4380d' },
  生鲜商超: { emoji: '🛒', color: '#1f7a36' },
  管道疏通: { emoji: '🚰', color: '#1677c8' },
  托育托管: { emoji: '👶', color: '#8b46c9' },
  跑腿代办: { emoji: '🛵', color: '#8c5a2b' },
  开锁换锁: { emoji: '🔑', color: '#6b7280' },
  宠物服务: { emoji: '🐾', color: '#8c5a2b' },
  搬家货运: { emoji: '🚚', color: '#d46b08' },
  洗衣洗鞋: { emoji: '👕', color: '#5b5bd6' },
  上门理发: { emoji: '💇', color: '#8b46c9' },
};
const OTHER = { emoji: '📦', color: '#8c5a2b' };
export const lookOf = (category: string) => LOOK[category] ?? OTHER;

/** 品类图标：彩色 emoji 放在浅色圆角方块里 */
export function CatIcon({ category, size = 44 }: { category: string; size?: number }) {
  const { emoji, color } = lookOf(category);
  return <Emoji e={emoji} size={Math.round(size * 0.53)} tile={size} color={color} />;
}

export function Stars({ value }: { value: number }) {
  return (
    <span className="lf-rate">
      <Star size={13} fill="currentColor" strokeWidth={0} />
      {value.toFixed(1)}
    </span>
  );
}
