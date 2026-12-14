import { Link } from 'react-router-dom';
import { Emoji } from '../../components';
import { BASE, dayText, type Entry, netAmount, yuan } from './api';

export function EntryRow({ e, showDate = false }: { e: Entry; showDate?: boolean }) {
  const income = e.kind === 'income';
  const sub = [
    e.note,
    e.source !== 'manual' && e.source_name,
    e.by && (e.payment ? `${e.by}缴` : `${e.by}记`),
    e.payment && e.payment.refunded_fen > 0 && `已退款 ¥${yuan(e.payment.refunded_fen)}`,
  ]
    .filter(Boolean)
    .join(' · ');
  const amount = netAmount(e);
  return (
    <Link to={`${BASE}/entry/${e.id}`} className="lg-row">
      <Emoji e={income ? '💰' : '🧾'} size={21} tile={40} color={income ? '#1f7a36' : '#3370ff'} />
      <span className="lg-row-main">
        <b>{e.merchant || (income ? '一笔收入' : '一笔支出')}</b>
        {showDate ? <small>{dayText(e.spent_on)}</small> : sub && <small>{sub}</small>}
      </span>
      <span className={`lg-amt${income ? ' in' : ''}`}>
        {amount > 0 && (income ? '+' : '-')}
        {yuan(amount)}
      </span>
    </Link>
  );
}
