import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ApiError, tokenStore } from '../api/client';
import { getMenu, offKeys } from '../api/menu';
import { FAMILY_PATH, LOGIN_PATH } from '../services/bind/flow';
import { type DemoHome, demoApi, LOGIN_URL } from './api';
import { useGlassPress } from './glass';
import Settings from './Settings';
import Stack from './Stack';
import { type MenuState, ToastLayer } from './ui';
import './demo.css';

/**
 * 居民端演示页（/r/demo/）：照手机端 agent 草图 v0.7 做的单会话「澍智管家」，给外人在手机上演示用。
 * 对话按剧本走（script.ts），报修建单和工单进度是真的（dev_demo 接口），后台工单池能看到。
 * 正式的管家、我的、工单页（B 负责）不受影响；演示结束后整个 demo/ 目录和 App.tsx 里一行路由删掉即可。
 */

interface HomeState {
  home: DemoHome | null;
  reload: () => void;
  /** 大字模式：整页字号放大（演示「按画像给老人大字」） */
  big: boolean;
  setBig: (v: boolean) => void;
  /** 打开设置面板（「我的」页的齿轮；全局侧边栏的齿轮走地址里的 settings，见下面） */
  openSettings: () => void;
  /** 运营后台下发的服务菜单（D-139）：服务页、首页常用服务、抽屉常用应用、快捷按钮都按它显示 */
  menu: MenuState;
  reloadMenu: () => void;
}

const HomeCtx = createContext<HomeState>({
  home: null,
  reload: () => {},
  big: false,
  setBig: () => {},
  openSettings: () => {},
  menu: null,
  reloadMenu: () => {},
});
export const useHome = () => useContext(HomeCtx);

/** 加到主屏幕后全屏打开演示页：Android 读 manifest，iPhone 读 index.html 里的 apple-mobile-web-app-* */
function useManifest() {
  useEffect(() => {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = '/r/demo/manifest.webmanifest';
    document.head.appendChild(link);
    const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const old = theme?.content;
    if (theme) theme.content = '#ffffff';
    return () => {
      link.remove();
      if (theme && old) theme.content = old;
    };
  }, []);
}

/** 这个元素能不能在手指移动的方向上再滚：往下拉（dy > 0）要求没滚到顶，往上推要求没滚到底 */
function canScroll(el: HTMLElement, dy: number): boolean {
  const s = getComputedStyle(el);
  if (!/(auto|scroll)/.test(s.overflowY) || el.scrollHeight <= el.clientHeight) return false;
  return dy > 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1;
}

/**
 * 键盘弹起时让整页正好等于可见区域（iOS 默认把整页往上推，顶栏被推出屏幕、输入框和键盘之间空一截）：
 * 高度跟 visualViewport 走，页面被系统滚动了就滚回去；同时关掉 body 的橡皮筋回弹，只让里面的列表滚。
 *
 * 键盘开着时在输入框、顶栏这些不能滚的地方上下滑，iOS 会把整个可见区域往上拖（键盘开着时页面比可见区域高），
 * 我们又在 scroll 事件里把它滚回去，两边来回拉扯，整页就抖。所以竖向滑动只交给手指下面真能往那个方向滚的列表，
 * 其余的 touchmove 一律 preventDefault，系统就不会去拖整页；列表滚到头也不再把滚动传给整页。
 */
function useVisualViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const body = document.body;
    const old = { rootOver: root.style.overscrollBehavior, bodyOver: body.style.overflow };
    root.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';

    let start = { x: 0, y: 0 };
    const touchStart = (e: TouchEvent) => {
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const touchMove = (e: TouchEvent) => {
      if (e.touches.length > 1) return; // 双指缩放不管
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (Math.abs(dx) > Math.abs(dy)) return; // 横滑留给抽屉、返回手势和横向卡片
      for (let el = e.target as HTMLElement | null; el && el !== body; el = el.parentElement) {
        if (canScroll(el, dy)) return;
      }
      e.preventDefault();
    };
    document.addEventListener('touchstart', touchStart, { passive: true });
    document.addEventListener('touchmove', touchMove, { passive: false });
    const unlock = () => {
      document.removeEventListener('touchstart', touchStart);
      document.removeEventListener('touchmove', touchMove);
      root.style.overscrollBehavior = old.rootOver;
      body.style.overflow = old.bodyOver;
    };
    if (!vv) return unlock;
    const fit = () => {
      root.style.setProperty('--dm-vh', `${vv.height}px`);
      // 键盘起来时底部安全区被键盘盖住，不用再留
      root.classList.toggle('dm-kb', window.innerHeight - vv.height > 120);
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    fit();
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    return () => {
      vv.removeEventListener('resize', fit);
      vv.removeEventListener('scroll', fit);
      root.style.removeProperty('--dm-vh');
      root.classList.remove('dm-kb');
      unlock();
    };
  }, []);
}

export default function DemoApp() {
  useManifest();
  useVisualViewport();
  useGlassPress();
  const [home, setHome] = useState<DemoHome | null>(null);
  const [settings, setSettings] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [big, setBig] = useState(false);
  // 全局侧边栏底部的齿轮（shell/drawer）：跳到「我的」并带上 settings，这里打开设置面板
  const location = useLocation();
  const nav = useNavigate();
  const wantSettings = (location.state as { settings?: boolean } | null)?.settings === true;
  useEffect(() => {
    if (!wantSettings) return;
    setSettings(true);
    nav(location.pathname, { replace: true, state: null });
  }, [wantSettings, location.pathname, nav]);
  const [menu, setMenu] = useState<MenuState>(null);
  const reloadMenu = useCallback(() => {
    setMenu(null);
    getMenu().then(
      (m) => setMenu({ off: offKeys(m) }),
      (e: unknown) => setMenu({ error: e instanceof ApiError ? e.message : String(e) }),
    );
  }, []);
  useEffect(reloadMenu, [reloadMenu]);

  const reload = useCallback(() => {
    demoApi
      .home()
      .then((h) => {
        setHome(h);
        setError(null);
      })
      .catch((e: unknown) => setError(e instanceof ApiError ? e : new ApiError(0, String(e))));
  }, []);
  useEffect(reload, [reload]);

  if (error?.status === 404 && !home) return <Navigate to={tokenStore.get() ? FAMILY_PATH : LOGIN_PATH} replace />;
  if (error?.status === 401) return <Enter />;
  if (error && !home) return <Failed message={error.message} retry={reload} />;

  return (
    <HomeCtx.Provider value={{ home, reload, big, setBig, openSettings: () => setSettings(true), menu, reloadMenu }}>
      <ToastLayer>
        <div className={`dm${big ? ' dm-big' : ''}`}>
          <Stack />
          {settings && <Settings onClose={() => setSettings(false)} />}
        </div>
      </ToastLayer>
    </HomeCtx.Provider>
  );
}

function Enter() {
  return (
    <div className="dm dm-center">
      <div className="dm-enter">
        <div className="dm-logo">澍</div>
        <h1>澍智管家</h1>
        <p>以演示居民的身份进入，报修会真的进到物业后台。</p>
        <a className="dm-btn dm-btn-lg" href={LOGIN_URL}>
          进入演示
        </a>
        <Link to="/s/bind/login">居民登录</Link>
      </div>
    </div>
  );
}

function Failed({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="dm dm-center">
      <div className="dm-enter">
        <h1>没连上后台</h1>
        <p>{message}</p>
        <button className="dm-btn dm-btn-lg" onClick={retry}>
          再试一次
        </button>
      </div>
    </div>
  );
}
