import { BadgeCheck, ChevronRight, Settings } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client';
import { Emoji, ErrorState, IosSheet } from '../components';
import { getInbox } from '../services/inbox/api';
import { demoApi, LIFE_ACTIVE } from './api';
import { cloudServiceUrl, compactServiceGroups, workAssistant } from './compact-services';
import { useHome } from './DemoApp';
import { LargeTitle } from './Layout';
import MineProfile from './MineProfile';
import { ServicesPocketView } from './ServicesPocket';
import { prepareServiceRoute, reduceServiceMotion } from './serviceNavigation';
import { type DemoService, initial, menuShows, TONE, useToast } from './ui';

export { TabBar } from './TabBar';

/** 「我的」里的一行：左边浅色方块里的 emoji，标题，右边灰字和箭头（或传进来的开关） */
export function Row({
  emoji,
  color,
  title,
  value,
  dot,
  onClick,
  right,
  busy,
}: {
  emoji: string;
  color: string;
  title: string;
  /** 右边的灰字；undefined 表示数据还没回来，显示一小段骨架 */
  value?: string;
  dot?: boolean;
  onClick?: () => void;
  right?: ReactNode;
  busy?: boolean;
}) {
  return (
    <button className="dm-row" aria-busy={busy || undefined} onClick={onClick}>
      <Emoji e={emoji} size={18} tile={34} color={color} />
      <span className="dm-tx">
        <b>{title}</b>
      </span>
      {right ?? (
        <span className="dm-rv">
          {dot && <span className="dm-dot" />}
          {value ?? <i className="sk dm-sk-v" />}
          <ChevronRight size={16} className="dm-chev" />
        </span>
      )}
    </button>
  );
}

/** 服务：采用云端精简版五组入口。运营关闭的服务不显示。 */
export function Services() {
  const nav = useNavigate();
  const toast = useToast();
  const scroller = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [cur, setCur] = useState(0);
  const [stuck, setStuck] = useState(false);
  const [cloudService, setCloudService] = useState<{ name: string; url: string } | null>(null);
  const { menu, reloadMenu } = useHome();
  const routeKey = useLocation().key;
  const pending = useRef<{ to: string; show: number; expire: number } | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);
  const clearPending = useCallback(() => {
    if (pending.current) {
      window.clearTimeout(pending.current.show);
      window.clearTimeout(pending.current.expire);
      pending.current = null;
    }
  }, []);
  useLayoutEffect(() => {
    void routeKey;
    setPreparing(null);
    return clearPending;
  }, [routeKey, clearPending]);

  const enter = (to: string) => {
    if (pending.current?.to === to) return;
    clearPending();
    const load = prepareServiceRoute(to);
    if (!load) {
      setPreparing(null);
      nav(to);
      return;
    }
    const fail = () => {
      if (pending.current !== job) return;
      clearPending();
      setPreparing(null);
      toast('服务暂未加载，请检查网络后再试');
    };
    const job = {
      to,
      show: window.setTimeout(() => setPreparing(to), 140),
      expire: window.setTimeout(fail, 12000),
    };
    pending.current = job;
    void load.then(() => {
      if (pending.current !== job) return;
      clearPending();
      setPreparing(null);
      nav(to);
    }, fail);
  };
  const groups = compactServiceGroups(menu);
  const showWork = menuShows(menu, workAssistant.key);
  const open = (service: DemoService) => {
    if (service.live) enter(service.to);
    else {
      clearPending();
      setPreparing(null);
      const url = cloudServiceUrl(service.key);
      if (url) setCloudService({ name: service.name, url });
      else toast(`${service.name}目前只在云端版本可用，本地还未同步`);
    }
  };

  const sections = () => [...(scroller.current?.querySelectorAll<HTMLElement>('[data-cat]') ?? [])];
  /** 分类条吸顶后的上沿、下沿（吸顶前它还在大标题下面，跳转要按吸顶后的位置算） */
  const pinned = () => {
    const el = scroller.current;
    const b = bar.current;
    if (!el || !b) return { top: 0, bottom: 0 };
    // 吸顶位置从滚动区的内边距下沿算起
    const top =
      el.getBoundingClientRect().top +
      Number.parseFloat(getComputedStyle(el).paddingTop) +
      Number.parseFloat(getComputedStyle(b).top);
    return { top, bottom: top + b.offsetHeight };
  };

  const onScroll = () => {
    const el = scroller.current;
    const b = bar.current;
    if (!el || !b) return;
    const pin = pinned();
    setStuck(b.getBoundingClientRect().top <= pin.top + 0.5);
    const line = pin.bottom + 24;
    let k = 0;
    sections().forEach((sec, i) => {
      if (sec.getBoundingClientRect().top <= line) k = i;
    });
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 2) k = groups.length - 1;
    setCur(k);
  };
  const jump = (i: number) => {
    const el = scroller.current;
    const sec = sections()[i];
    if (!el || !sec) return;
    const top = el.scrollTop + sec.getBoundingClientRect().top - pinned().bottom - 8;
    el.scrollTo({ top, behavior: reduceServiceMotion() ? 'instant' : 'smooth' });
  };
  // 选中的分类滚到分类条中间
  useEffect(() => {
    const row = bar.current?.firstElementChild as HTMLElement | null;
    const chip = row?.children[cur] as HTMLElement | undefined;
    if (row && chip)
      row.scrollTo({
        left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2,
        behavior: reduceServiceMotion() ? 'instant' : 'smooth',
      });
  }, [cur]);

  return (
    <div className="dm-page dm-tabpage dm-services-page fp-screen">
      {preparing && (
        <span className="dm-service-status" role="status">
          正在打开服务
        </span>
      )}
      <div className="dm-pscroll" ref={scroller} onScroll={onScroll}>
        {menu && 'error' in menu && (
          <>
            <LargeTitle title="服务" />
            <ErrorState message={`服务菜单暂时没连上：${menu.error}`} onRetry={reloadMenu} />
          </>
        )}
        {!menu && <ServicesSkeleton />}
        {groups.length > 0 && (
          <ServicesPocketView
            groups={groups}
            workItem={showWork ? { ...workAssistant, live: true } : undefined}
            preparing={preparing}
            onOpen={open}
            onOpenWork={() => enter(workAssistant.to)}
          />
        )}
        {menu && 'off' in menu && groups.length === 0 && !showWork && (
          <div className="dm-empty">物业还没给这个小区开通服务</div>
        )}
      </div>
      {cloudService && (
        <IosSheet title={cloudService.name} onClose={() => setCloudService(null)}>
          <p>这个入口还未同步到本地，可到云端 Community 使用。</p>
          <a className="r-btn" href={cloudService.url} target="_blank" rel="noopener noreferrer">
            打开云端服务
          </a>
        </IosSheet>
      )}
    </div>
  );
}

/** 服务菜单还没读回来：两组宫格的骨架 */
function ServicesSkeleton() {
  return (
    <div role="status" aria-label="加载中">
      {[8, 4].map((n) => (
        <div key={n} className="dm-svs">
          <div className="dm-svs-h">
            <i className="sk" style={{ width: 72, height: 20 }} />
          </div>
          <div className="dm-svg">
            {Array.from({ length: n }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: 固定的占位块，顺序不变
              <span key={i} className="dm-sv">
                <i className="sk dm-sv-i" />
                <i className="sk" style={{ width: 48, height: 12 }} />
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/* ---------------- 工单（已拆至 demo/Tickets.tsx，1:1 对齐生活缴费） ---------------- */
export { Tickets } from './Tickets';

/* ---------------- 我的 ---------------- */

/** 我的：头像和房屋在顶上，下面是四个数（点了直接去办）、积分卡、常用入口和设置 */
export function Mine() {
  return <MineProfile />;
}
