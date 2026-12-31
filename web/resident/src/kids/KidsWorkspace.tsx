import { Lock, LogOut, ShieldCheck } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useToast } from '../components';
import { BillsSheet } from '../services/bills/BillsUi';
import '../services/bills/bills.css';
import { useSession } from '../shell/session';
import { exitCode, exitKidsMode } from './api';
import { useKidsClock } from './KidsClock';
import './kids-apple.css';

/**
 * 儿童模式统一苹果风工作台顶栏：
 * 左侧问候 + 副标题；右侧剩余时长微环胶囊 + 家长锁图标（点击拉起 BillsSheet 验证码退出弹窗）。
 */
export function KidsWorkspaceHeader({
  avatar,
  title,
  subtitle,
  rightExtra,
}: {
  avatar: string;
  title: string;
  subtitle?: string;
  rightExtra?: ReactNode;
}) {
  const { status } = useKidsClock();
  const [exitOpen, setExitOpen] = useState(false);

  const leftMin = status ? Math.max(0, Math.ceil(status.left_seconds / 60)) : null;
  const pct = status?.limit_seconds ? Math.max(0, Math.min(1, status.left_seconds / status.limit_seconds)) : 1;
  const low = leftMin !== null && leftMin <= 5;
  const r = 7;
  const c = 2 * Math.PI * r;
  const dash = c * pct;

  return (
    <>
      <header className="kw-header">
        <div className="kw-head-left">
          <span className="kw-head-av" aria-hidden="true">
            {avatar.slice(0, 1)}
          </span>
          <div className="kw-head-tx">
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </div>
        </div>
        <div className="kw-head-right">
          {leftMin !== null && (
            <span className={`kw-time-pill${low ? ' is-low' : ''}`} title={`今日还能用 ${leftMin} 分钟`}>
              <svg className="kw-ring" width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
                <circle className="kw-ring-bg" cx="9" cy="9" r={r} />
                <circle
                  className="kw-ring-fg"
                  cx="9"
                  cy="9"
                  r={r}
                  strokeDasharray={`${dash} ${c}`}
                  transform="rotate(-90 9 9)"
                />
              </svg>
              <span>{leftMin} 分钟</span>
            </span>
          )}
          {rightExtra}
          <button
            type="button"
            className="kw-lock-btn"
            aria-label="家长退出儿童模式"
            title="家长退出儿童模式"
            onClick={() => setExitOpen(true)}
          >
            <Lock size={16} strokeWidth={2.1} />
          </button>
        </div>
      </header>
      <KidsExitSheet open={exitOpen} onClose={() => setExitOpen(false)} />
    </>
  );
}

/** 家长临时密码退出儿童模式弹窗（统一 BillsSheet 苹果液态玻璃风格，任意儿童页均可呼出） */
export function KidsExitSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const navigate = useNavigate();
  const { leaveKids } = useSession();
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);

  const exit = async () => {
    if (pin.length < 4 || busy) return;
    setBusy(true);
    try {
      await exitKidsMode(pin);
      leaveKids();
      setPin('');
      onClose();
      toast('已退出儿童模式');
      navigate('/', { replace: true });
    } catch (e) {
      toast((e as Error).message, 'err');
      setBusy(false);
    }
  };

  const close = () => {
    if (busy) return;
    setPin('');
    onClose();
  };

  return (
    <BillsSheet open={open} title="退出儿童模式" subtitle="请输入家长开启时设置的临时密码" onClose={close}>
      <div className="kw-exit-body">
        <div className="kw-exit-tip">
          <ShieldCheck size={18} strokeWidth={2} />
          <p>为防止孩子误退，请输入开启儿童模式时设置的 4–6 位临时密码。</p>
        </div>
        <input
          className="kw-code-input"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          placeholder="输入 4–6 位临时密码"
          aria-label="临时密码"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
        />
        <div className="kw-exit-actions">
          <button type="button" className="kd-a-btn-ghost" onClick={close} disabled={busy}>
            先不退出
          </button>
          <button type="button" className="kw-btn-danger" onClick={() => void exit()} disabled={busy || pin.length < 4}>
            <LogOut size={15} />
            {busy ? '验证中…' : '确认退出'}
          </button>
        </div>
      </div>
    </BillsSheet>
  );
}
