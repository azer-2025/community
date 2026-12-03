import { useCallback } from 'react';
import { type CreditSummary, getCredits } from '../../api/credits';
import { useLoad } from '../../components';
import './credits.css';

const KIND_NAME: Record<string, string> = {
  grant_month: '月赠',
  grant_promo: '运营赠送',
  consume: '使用',
  refund: '退回',
  expire: '过期',
  adjust: '调整',
};

const ACTION_NAME: Record<string, string> = {
  ai_chat: 'AI 店长对话',
  ai_marketing: '营销文案（3 稿）',
  ai_marketing_single: '营销文案（1 稿）',
  ai_marketing_revise: '营销改稿',
  ai_review_reply: '评价回复',
  ai_notice: '店内通知',
  ai_image: '配图',
  ai_vision: '拍图识物',
  ai_asr: '语音',
};

/** 还有几天到期：运营赠送没有到期日就不显示 */
function daysLeft(value: string | null): string {
  if (!value) return '不过期';
  const days = Math.ceil((new Date(value).getTime() - Date.now()) / 86400000);
  if (days <= 0) return '今天到期';
  return days + ' 天后到期';
}

export default function Credits() {
  const load = useCallback(() => getCredits(), []);
  const [data, , error] = useLoad<CreditSummary>(load);
  if (error) return <div className="cr-empty">读不到积分：{error}</div>;
  if (!data) return <div className="cr-empty">正在读积分…</div>;
  return (
    <div className="cr">
      <div className="cr-hero">
        <div className="cr-num">{data.balance}</div>
        <div className="cr-unit">分</div>
        <p className="cr-note">1 分 = 0.01 元，只用于抵扣 AI 功能的成本，不能购买。每月 1 号自动补 500 分。</p>
      </div>

      <h3 className="cr-h">积分来源</h3>
      {data.batches.length === 0 ? (
        <div className="cr-empty">还没有积分。每月 1 号会自动发 500 分。</div>
      ) : (
        <ul className="cr-list">
          {data.batches.map((b) => (
            <li key={b.id}>
              <span className="cr-k">{KIND_NAME[b.kind] ?? b.kind}</span>
              <span className="cr-v">
                {b.remaining} / {b.amount}
              </span>
              <span className="cr-dim">{daysLeft(b.expires_at)}</span>
            </li>
          ))}
        </ul>
      )}

      <h3 className="cr-h">最近的记录</h3>
      {data.ledger.length === 0 ? (
        <div className="cr-empty">还没有用过 AI 功能。</div>
      ) : (
        <ul className="cr-list">
          {data.ledger.map((row) => (
            <li key={row.id}>
              <span className="cr-k">
                {row.action ? (ACTION_NAME[row.action] ?? row.action) : (KIND_NAME[row.kind] ?? row.kind)}
              </span>
              <span className={row.delta > 0 ? 'cr-up' : 'cr-down'}>{row.delta > 0 ? '+' + row.delta : row.delta}</span>
              <span className="cr-dim">{row.at.slice(0, 16).replace('T', ' ')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
