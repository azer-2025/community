import { Link } from 'react-router-dom';
import { BASE, type Entry, yuan } from './api';

/** 分类的颜色：按支出分类的顺序取，收入一律绿色 */
const HUES = [
  '#e8833a',
  '#3a9b6a',
  '#3370ff',
  '#8e5cd9',
  '#c2410c',
  '#0e8fa8',
  '#d64561',
  '#a0782c',
  '#5b6ee1',
  '#c0569e',
  '#d9a400',
  '#8a8a8e',
];
const ORDER = [
  'food',
  'grocery',
  'daily',
  'transport',
  'housing',
  'utility',
  'medical',
  'education',
  'fun',
  'clothing',
  'gift',
  'other',
];

export function hueOf(category: string) {
  const i = ORDER.indexOf(category);
  return i < 0 ? '#1f7a36' : HUES[i];
}

export function EntryRow({ e }: { e: Entry }) {
  const income = e.kind === 'income';
  const sub = [e.note, e.by && `${e.by}记`, e.source !== 'manual' && e.source_name].filter(Boolean).join(' · ');
  return (
    <Link to={`${BASE}/entry/${e.id}`} className="lg-row">
      <span className="lg-ic" style={{ '--hue': hueOf(e.category) } as React.CSSProperties}>
        {e.category_name.slice(0, 1)}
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
