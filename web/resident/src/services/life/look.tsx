import {
  AirVent,
  Baby,
  Bike,
  Droplets,
  HeartHandshake,
  KeyRound,
  type LucideIcon,
  Package,
  PawPrint,
  Scissors,
  Shirt,
  ShoppingBasket,
  Soup,
  SprayCan,
  Star,
  Stethoscope,
  Truck,
  Wrench,
} from 'lucide-react';

/** 品类的图标和颜色（品类来自运营端 rules.SERVICES）；没列到的用通用图标 */
const LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  家政保洁: { icon: SprayCan, color: '#0f9488' },
  家电维修: { icon: Wrench, color: '#3370ff' },
  家电清洗: { icon: AirVent, color: '#5b5bd6' },
  居家养老: { icon: HeartHandshake, color: '#d46b08' },
  老年助餐: { icon: Soup, color: '#d46b08' },
  健康医疗: { icon: Stethoscope, color: '#d4380d' },
  生鲜商超: { icon: ShoppingBasket, color: '#1f7a36' },
  管道疏通: { icon: Droplets, color: '#1677c8' },
  托育托管: { icon: Baby, color: '#8b46c9' },
  跑腿代办: { icon: Bike, color: '#8c5a2b' },
  开锁换锁: { icon: KeyRound, color: '#6b7280' },
  宠物服务: { icon: PawPrint, color: '#8c5a2b' },
  搬家货运: { icon: Truck, color: '#d46b08' },
  洗衣洗鞋: { icon: Shirt, color: '#5b5bd6' },
  上门理发: { icon: Scissors, color: '#8b46c9' },
};
const OTHER = { icon: Package, color: '#8c5a2b' };
export const lookOf = (category: string) => LOOK[category] ?? OTHER;

/** 品类图标：带底色的圆角方块 */
export function CatIcon({ category, size = 44 }: { category: string; size?: number }) {
  const { icon: Icon, color } = lookOf(category);
  return (
    <span className="lf-ic" style={{ width: size, height: size, color, background: `${color}14` }}>
      <Icon size={Math.round(size * 0.5)} strokeWidth={1.9} />
    </span>
  );
}

export function Stars({ value }: { value: number }) {
  return (
    <span className="lf-rate">
      <Star size={13} fill="currentColor" strokeWidth={0} />
      {value.toFixed(1)}
    </span>
  );
}
