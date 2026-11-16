import {
  BriefcaseBusiness,
  CarFront,
  Carrot,
  Clapperboard,
  Coins,
  Ellipsis,
  Gift,
  GraduationCap,
  HandCoins,
  House,
  Landmark,
  type LucideIcon,
  Pill,
  Shirt,
  ShoppingBasket,
  Undo2,
  UtensilsCrossed,
  Zap,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BASE, type Entry, yuan } from './api';

/** 分类的颜色和图标：支出各有颜色，收入一律绿色 */
const CATS: Record<string, [string, LucideIcon]> = {
  food: ['#e8833a', UtensilsCrossed],
  grocery: ['#3a9b6a', Carrot],
  daily: ['#3370ff', ShoppingBasket],
  transport: ['#8e5cd9', CarFront],
  housing: ['#c2410c', House],
  utility: ['#0e8fa8', Zap],
  medical: ['#d64561', Pill],
  education: ['#a0782c', GraduationCap],
  fun: ['#5b6ee1', Clapperboard],
  clothing: ['#c0569e', Shirt],
  gift: ['#d9a400', Gift],
  other: ['#8a8a8e', Ellipsis],
};
const INCOME_HUE = '#1f7a36';
const INCOME_ICONS: Record<string, LucideIcon> = {
  salary: BriefcaseBusiness,
  pension: Landmark,
  bonus: Coins,
  refund: Undo2,
};

export function hueOf(category: string) {
  return CATS[category]?.[0] ?? INCOME_HUE;
}

function iconOf(category: string) {
  return CATS[category]?.[1] ?? INCOME_ICONS[category] ?? HandCoins;
}

export function EntryRow({ e }: { e: Entry }) {
  const income = e.kind === 'income';
  const Icon = iconOf(e.category);
  const sub = [e.note, e.by && `${e.by}记`, e.source !== 'manual' && e.source_name].filter(Boolean).join(' · ');
  return (
    <Link to={`${BASE}/entry/${e.id}`} className="lg-row">
      <span className="lg-ic" style={{ '--hue': hueOf(e.category) } as React.CSSProperties}>
        <Icon size={20} strokeWidth={1.9} aria-hidden />
      </span>
      <span className="lg-row-main">
        <b>{e.merchant || e.category_name}</b>
        <small>{sub || e.category_name}</small>
      </span>
      <span className={`lg-amt${income ? ' in' : ''}`}>
        {income ? '+' : '-'}
        {yuan(e.amount_fen)}
      </span>
    </Link>
  );
}
