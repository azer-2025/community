import { Crown, HeartHandshake, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { ApiError } from '../api/client';
import { demoApi, type LifeBenefits } from './api';
import { shortTime, TONE, tone, useToast } from './ui';
import './life-benefits.css';

/**
 * 生活助手顶上的「我的权益」（D-212）：今天有效的会员卡，推给我的券（点「领取」），领了的券下单时自动用。
 * 会员和券都在运营端按居民账户算；居民端还没有付款，所以这里只展示、不卖卡（金卡体验卡是券，领了就开通）。
 */

const CARD_LOOK: Record<string, { icon: LucideIcon; color: string }> = {
  gold: { icon: Crown, color: '#c8961e' },
  silver: { icon: Crown, color: TONE.gray },
  elder: { icon: HeartHandshake, color: TONE.orange },
};

/** 2026-11-20 → 11月20日（不是今年的带上年份） */
function dateText(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return `${y === new Date().getFullYear() ? '' : `${y}年`}${m}月${d}日`;
}

const zhe = (discount: number) => `${+(discount * 10).toFixed(1)} 折`;

export function Perks({ b, onClaimed }: { b: LifeBenefits | null; onClaimed: (b: LifeBenefits) => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  if (!b || (b.cards.length === 0 && b.coupons.length === 0)) return null;

  const claim = (id: number, name: string) => {
    setBusy(id);
    demoApi.lifeClaim(id).then(
      (n) => {
        setBusy(null);
        navigator.vibrate?.(12);
        toast(`已领取「${name}」，下单时自动用`);
        onClaimed(n);
      },
      (e: unknown) => {
        setBusy(null);
        toast(e instanceof ApiError ? e.message : String(e));
      },
    );
  };

  return (
    <div className="dm-perk">
      {b.cards.map((c) => {
        const look = CARD_LOOK[c.level] ?? CARD_LOOK.gold;
        const Icon = look.icon;
        return (
          <div key={`${c.level}-${c.end_on}`} className="dm-perk-card" style={tone(look.color)}>
            <span className="dm-perk-ic">
              <Icon size={19} strokeWidth={2} />
            </span>
            <span className="dm-perk-t">
              <b>{c.name}</b>
              <small>
                {c.categories.length ? c.categories.join('、') : '全部服务'} {zhe(c.discount)} · 到 {dateText(c.end_on)}
              </small>
            </span>
          </div>
        );
      })}
      {b.coupons.length > 0 && (
        <div className="dm-perk-cps">
          {b.coupons.map((c) => (
            <div key={c.id} className={`dm-cpn${c.status === 'claimed' ? ' got' : ''}`}>
              <b className="dm-cpn-face">{c.face}</b>
              <span className="dm-cpn-t">
                <b>{c.name}</b>
                <small>{c.rule}</small>
                <small>{c.status === 'claimed' ? `${shortTime(c.until)} 前可用` : `${dateText(c.until)} 前领取`}</small>
              </span>
              {c.status === 'issued' ? (
                <button className="dm-cpn-go" disabled={busy !== null} onClick={() => claim(c.id, c.name)}>
                  {busy === c.id ? '领取中' : '领取'}
                </button>
              ) : (
                <em className="dm-cpn-got">已领取</em>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
