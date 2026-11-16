import { Link } from 'react-router-dom';
import { Emoji } from '../../components';
import { BASE, type Entry, yuan } from './api';

/** 分类的颜色和 emoji 图标：支出各有颜色，收入一律绿色 */
const CATS: Record<string, [string, string]> = {
  food: ['#e8833a', '🍜'],
  grocery: ['#3a9b6a', '🥕'],
  daily: ['#3370ff', '🧴'],
  transport: ['#8e5cd9', '🚗'],
  housing: ['#c2410c', '🏠'],
  utility: ['#0e8fa8', '⚡'],
  medical: ['#d64561', '💊'],
  education: ['#a0782c', '🎓'],
  fun: ['#5b6ee1', '🎬'],
  clothing: ['#c0569e', '👕'],
  gift: ['#d9a400', '🎁'],
  other: ['#8a8a8e', '📦'],
};
const INCOME_HUE = '#1f7a36';
const INCOME_ICONS: Record<string, string> = {
  salary: '💼',
  pension: '🏦',
  bonus: '💰',
  refund: '↩️',
};

export function hueOf(category: string) {
  return CATS[category]?.[0] ?? INCOME_HUE;
}

function iconOf(category: string) {
  return CATS[category]?.[1] ?? INCOME_ICONS[category] ?? '💵';
}

export function EntryRow({ e }: { e: Entry }) {
  const income = e.kind === 'income';
  const sub = [e.note, e.by && `${e.by}记`, e.source !== 'manual' && e.source_name].filter(Boolean).join(' · ');
  return (
    <Link to={`${BASE}/entry/${e.id}`} className="lg-row">
      <Emoji e={iconOf(e.category)} size={21} tile={40} color={hueOf(e.category)} />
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
