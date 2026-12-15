import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SERVICES } from '../services';
import { preloadService } from '../shell/ServiceHost';
import { type MenuState, useToast } from './ui';

function prepareServiceRoute(to: string) {
  const service = SERVICES.find((entry) => to.startsWith(entry.path));
  if (service) return preloadService(service);
  if (to.startsWith('/demo/account/') || to.startsWith('/demo/elder/')) return import('./ResidentPages');
}

export function reduceServiceMotion() {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

// /s/* 在居民首页之外，返回时目录会重新挂载。仅在内存留上一次来源的历史条目和滚动位置。
let origin: { key: string; top: number } | undefined;

export function useServiceEntry(scroller: RefObject<HTMLDivElement | null>, menu: MenuState) {
  const nav = useNavigate();
  const toast = useToast();
  const { key } = useLocation();
  const pending = useRef<{ to: string; show: number; expire: number } | null>(null);
  const [preparing, setPreparing] = useState<string | null>(null);

  const clearPending = useCallback(() => {
    if (!pending.current) return;
    window.clearTimeout(pending.current.show);
    window.clearTimeout(pending.current.expire);
    pending.current = null;
  }, []);

  useLayoutEffect(() => {
    setPreparing(null);
    if (origin && origin.key !== key) origin = undefined;
    if (origin && menu && 'off' in menu && scroller.current) {
      scroller.current.scrollTop = origin.top;
      origin = undefined;
    }
    // 切换标签、离开页面或刷新菜单之后，旧的加载结果不能再抢走当前页面。
    return clearPending;
  }, [key, menu, scroller, clearPending]);

  const enter = (to: string) => {
    if (pending.current?.to === to) return;
    clearPending();
    setPreparing(null);
    const load = prepareServiceRoute(to);
    if (!load) {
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
      if (to.startsWith('/s/') && scroller.current) origin = { key, top: scroller.current.scrollTop };
      nav(to);
    }, fail);
  };

  return { enter, preparing };
}
