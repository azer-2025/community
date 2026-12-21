import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { Emoji } from '../components';
import { type KidsStatus, kidsBeat, kidsStatus } from './api';

interface Clock {
  status: KidsStatus | null;
  /** 接口回了 423 后调一下，马上显示锁定页 */
  refresh: () => void;
}

const ClockCtx = createContext<Clock>({ status: null, refresh: () => {} });
export const useKidsClock = () => useContext(ClockCtx);

/**
 * 儿童服务的计时（docs/rules/children.md「使用时长」）：页面在前台时每 30 秒报一次成长伙伴的计时接口，
 * 几个儿童服务算同一份每天时长。锁了整页盖上锁定页；连续用满 30 分钟弹一次休息提醒。
 */
export function KidsClock({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<KidsStatus | null>(null);
  const [rest, setRest] = useState(false);
  const [error, setError] = useState('');

  const report = useCallback(async (count: boolean) => {
    try {
      const s = await (count ? kidsBeat() : kidsStatus());
      setStatus(s);
      setError('');
      if (s.rest) setRest(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    report(true);
    const timer = window.setInterval(() => document.visibilityState === 'visible' && report(true), 30_000);
    const onShow = () => document.visibilityState === 'visible' && report(true);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [report]);

  return (
    <ClockCtx.Provider value={{ status, refresh: () => report(false) }}>
      {children}
      {error && !status && <p className="kd-clock-err">时间没同步上：{error}</p>}
      {status?.locked && <LockScreen status={status} />}
      {rest && !status?.locked && (
        <div className="kw-mask" role="dialog" aria-modal="true" aria-label="休息一下">
          <div className="kw-modal">
            <span className="kw-modal-icon">
              <Emoji e="☕" size={36} />
            </span>
            <h3>学了 30 分钟啦，休息一下吧</h3>
            <p>站起来走一走，看看窗外远处的东西，眼睛会舒服很多。</p>
            <button type="button" className="kd-a-btn-primary kw-modal-btn" onClick={() => setRest(false)}>
              休息好了
            </button>
          </div>
        </div>
      )}
    </ClockCtx.Provider>
  );
}

function LockScreen({ status }: { status: KidsStatus }) {
  const night = status.reason === 'quiet';
  return (
    <div className={`kw-lock${night ? ' is-night' : ''}`} role="alertdialog" aria-label="锁定了">
      <div className="kw-lock-card">
        <span className="kw-modal-icon">
          <Emoji e={night ? '🌙' : '⏰'} size={40} />
        </span>
        <h2>{status.message}</h2>
        <p>
          {status.reason === 'time_up'
            ? `今天学了 ${Math.round(status.used_seconds / 60)} 分钟，做到一半的已经存好，明天接着来。`
            : status.reason === 'window'
              ? `学习时段是 ${status.window[0]} 到 ${status.window[1]}。`
              : '早点睡，明天学得更快。'}
        </p>
        <small>要多用一会儿，请爸爸妈妈在他们的手机上加时间</small>
      </div>
    </div>
  );
}

/** 顶部的小时间条：还剩几分钟 */
export function TimeLeft() {
  const { status } = useKidsClock();
  if (!status) return null;
  const left = Math.ceil(status.left_seconds / 60);
  const pct = status.limit_seconds ? Math.min(1, status.used_seconds / status.limit_seconds) : 1;
  return (
    <div className={`kd-timeleft ${left <= 5 ? 'low' : ''}`}>
      <span className="kd-timeleft-bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${1 - pct})` }} />
      </span>
      <span>还能用 {left} 分钟</span>
    </div>
  );
}
