import { Link } from 'react-router-dom';
import { Emoji } from '../../components';
import { BASE, dayText, type Entry, yuan } from './api';
import { getEntryNetFen, isCustomCategoryId, loadCustomCategories, resolveEntryCategory } from './custom-categories';
import { formatFenFixed } from './split-store';

/** 分类的颜色和 emoji 图标：支出各有柔和高级色，收入一律苹果绿 */
const CATS: Record<string, [string, string]> = {
  food: ['#C47DF5', '🍜'],
  grocery: ['#34D399', '🥕'],
  daily: ['#60A5FA', '🧴'],
  transport: ['#F5D01A', '🚗'],
  housing: ['#FB923C', '🏠'],
  utility: ['#38BDF8', '⚡'],
  medical: ['#F472B6', '💊'],
  education: ['#8B6D73', '🎓'],
  fun: ['#A78BFA', '🎬'],
  clothing: ['#E879F9', '👕'],
  gift: ['#FBBF24', '🎁'],
  other: ['#A1A1AA', '📦'],
};
const INCOME_HUE = '#16A34A';
const INCOME_ICONS: Record<string, string> = {
  salary: '💼',
  pension: '🏦',
  bonus: '💰',
  refund: '↩️',
};

export function hueOf(category: string) {
  return CATS[category]?.[0] ?? INCOME_HUE;
}

export function iconOf(category: string) {
  if (isCustomCategoryId(category)) {
    const found = loadCustomCategories().find((c) => c.id === category);
    if (found) return found.emoji;
    return '🏷️';
  }
  return CATS[category]?.[1] ?? INCOME_ICONS[category] ?? '💵';
}

export function EntryRow({ e, showDate = false }: { e: Entry; showDate?: boolean }) {
  const income = e.kind === 'income';
  const cat = resolveEntryCategory(e);
  const pay = (e as unknown as { payment?: { refunded_fen?: number } | null }).payment;
  const amount = getEntryNetFen(e);
  const sub = showDate
    ? [
        dayText(e.spent_on),
        e.by && (pay ? `${e.by}缴` : `${e.by}记`),
        pay && (pay.refunded_fen ?? 0) > 0 && `已退款 ¥${yuan(pay.refunded_fen ?? 0)}`,
        e.note,
      ]
        .filter(Boolean)
        .slice(0, 2)
        .join(' · ')
    : [e.note, e.by && `${e.by}记`, e.source !== 'manual' && e.source_name].filter(Boolean).join(' · ');

  return (
    <Link to={`${BASE}/entry/${e.id}`} className="sb-entry-row">
      <Emoji
        e={cat.emoji ?? iconOf(cat.category)}
        size={21}
        tile={42}
        color={cat.isCustom ? '#C47DF5' : income ? INCOME_HUE : hueOf(cat.category)}
      />
      <span className="sb-entry-main">
        <b>{e.merchant || cat.name}</b>
        <small>{sub || cat.name}</small>
      </span>
      <span className={`sb-amt-pill${income ? ' is-in' : ''}`}>
        <i>{income ? '+¥' : '¥'}</i>
        {formatFenFixed(amount)}
      </span>
    </Link>
  );
}
