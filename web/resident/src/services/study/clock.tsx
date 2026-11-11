import { Coffee, MoonStar, Timer } from 'lucide-react';
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client';
import { Button } from '../../components';
import { type KidsStatus, kidsBeat, kidsStatus } from './api';

interface Clock {
  status: KidsStatus | null;
  /** 接口回了 423（时间用完、夜里、不在时段）后调一下，马上显示锁定页 */
  refresh: () => void;
}

const ClockCtx = createContext<Clock>({ status: null, refresh: () => {} });
export const useClock = () => useContext(ClockCtx);

/** 423 是后端锁定（docs/rules/children.md「使用时长」），页面上统一转成锁定页，不弹错误。 */
export const isLocked = (e: unknown) => e instanceof ApiError && e.status === 423;

/**
 * 儿童模式下的计时（B3-52）：页面在前台时每 30 秒报一次，后端累计今天的时长并判锁定。
 * 锁了就整页盖上锁定页；连续用满 30 分钟弹一次休息提醒。切到后台不报，后端也就不计。
 */
export function KidsClock({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<KidsStatus | null>(null);
  const [rest, setRest] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<number>(0);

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
    const tick = () => {
      if (document.visibilityState === 'visible') report(true);
    };
    timer.current = window.setInterval(tick, 30_000);
    const onShow = () => document.visibilityState === 'visible' && report(true);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer.current);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [report]);

  return (
    <ClockCtx.Provider value={{ status, refresh: () => report(false) }}>
      {children}
      {error && !status && <p className="st-clock-err">时间没同步上：{error}</p>}
      {status?.locked && <LockScreen status={status} />}
      {rest && !status?.locked && (
        <div className="st-sheet-mask" role="dialog" aria-modal="true" aria-label="休息一下">
          <div className="st-sheet st-rest">
            <span className="st-rest-icon">
              <Coffee size={34} strokeWidth={1.6} />
            </span>
            <h3>学了 30 分钟啦，休息一下吧</h3>
            <p>站起来走一走，看看窗外远处的东西，眼睛会舒服很多。</p>
            <Button block onClick={() => setRest(false)}>
              休息好了
            </Button>
          </div>
        </div>
      )}
    </ClockCtx.Provider>
  );
}

function LockScreen({ status }: { status: KidsStatus }) {
  const night = status.reason === 'quiet';
  return (
    <div className={`st-lock ${night ? 'night' : ''}`} role="alertdialog" aria-label="成长伙伴锁定了">
      <span className="st-lock-icon">
        {night ? <MoonStar size={44} strokeWidth={1.5} /> : <Timer size={44} strokeWidth={1.5} />}
      </span>
      <h2>{status.message}</h2>
      <p>
        {status.reason === 'time_up'
          ? `今天学了 ${Math.round(status.used_seconds / 60)} 分钟，没讲完的题已经存好，明天接着讲。`
          : status.reason === 'window'
            ? `学习时段是 ${status.window[0]} 到 ${status.window[1]}。`
            : '早点睡，明天学得更快。'}
      </p>
      <small>要多用一会儿，请爸爸妈妈在他们的手机上加时间</small>
    </div>
  );
}

/** 顶部的小时间条：还剩几分钟 */
export function TimeLeft() {
  const { status } = useClock();
  if (!status) return null;
  const left = Math.ceil(status.left_seconds / 60);
  const pct = status.limit_seconds ? Math.min(1, status.used_seconds / status.limit_seconds) : 1;
  return (
    <div className={`st-timeleft ${left <= 5 ? 'low' : ''}`}>
      <span className="st-timeleft-bar" aria-hidden="true">
        <i style={{ transform: `scaleX(${1 - pct})` }} />
      </span>
      <span>还能用 {left} 分钟</span>
    </div>
  );
}
