import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { ApiError } from '../api/client';
import { type DemoHome, demoApi, LOGIN_URL } from './api';
import Stack from './Stack';
import { ToastLayer } from './ui';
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
}

const HomeCtx = createContext<HomeState>({ home: null, reload: () => {}, big: false, setBig: () => {} });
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

/**
 * 键盘弹起时让整页正好等于可见区域（iOS 默认把整页往上推，顶栏被推出屏幕、输入框和键盘之间空一截）：
 * 高度跟 visualViewport 走，页面被系统滚动了就滚回去；同时关掉 body 的橡皮筋回弹，只让里面的列表滚。
 */
function useVisualViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    const root = document.documentElement;
    const body = document.body;
    const old = { rootOver: root.style.overscrollBehavior, bodyOver: body.style.overflow };
    root.style.overscrollBehavior = 'none';
    body.style.overflow = 'hidden';
    if (!vv) return;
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
      root.style.overscrollBehavior = old.rootOver;
      body.style.overflow = old.bodyOver;
    };
  }, []);
}

export default function DemoApp() {
  useManifest();
  useVisualViewport();
  const [home, setHome] = useState<DemoHome | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [big, setBig] = useState(false);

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

  if (error?.status === 401) return <Enter />;
  if (error && !home) return <Failed message={error.message} retry={reload} />;

  return (
    <HomeCtx.Provider value={{ home, reload, big, setBig }}>
      <ToastLayer>
        <div className={`dm${big ? ' dm-big' : ''}`}>
          <Stack />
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
