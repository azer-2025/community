import { Phone, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Emoji } from '../../../components';
import { BASE, type Hotline } from '../api';

/** 援助热线卡片：点号码直接拨打。 */
export function Hotlines({ list, compact }: { list: Hotline[]; compact?: boolean }) {
  return (
    <div className={`mi-hotlines${compact ? ' compact' : ''}`}>
      {list.map((h) => (
        <a key={h.phone} href={`tel:${h.phone.replace(/-/g, '')}`} className="mi-hotline">
          <Phone size={18} />
          <span>
            <b>{h.phone}</b>
            <small>{h.name}</small>
          </span>
        </a>
      ))}
    </div>
  );
}

/** 高风险时整屏提示：先打热线，再转专业咨询师。 */
export function SafetySheet({
  hotlines,
  source,
  onClose,
}: {
  hotlines: Hotline[];
  source: 'chat' | 'test';
  onClose: () => void;
}) {
  return (
    <div className="mi-sheet" role="alertdialog" aria-modal="true" aria-label="请马上找人帮忙">
      <div className="mi-sheet-box">
        <button type="button" className="mi-sheet-x" onClick={onClose} aria-label="关闭">
          <X size={22} />
        </button>
        <Emoji e="🤗" size={44} />
        <h2>你不是一个人</h2>
        <p>你现在的感受很重要。请马上拨打援助热线，那里有专业的人 24 小时陪你；有危险请立刻打 120 或 110。</p>
        <Hotlines list={hotlines} />
        <Link to={`${BASE}/refer?from=${source}`} className="mi-sheet-go">
          转专业咨询师，留电话等联系
        </Link>
      </div>
    </div>
  );
}
