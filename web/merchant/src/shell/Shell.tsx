import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../api/client';
import type { MarketingMeta } from '../api/marketing';
import { useSession } from '../session';
import { buildDemo, type DemoData, type OrderStatus } from './demo';
import { useGlassPress } from './glass';
import { HomeCtx, type HomeState } from './home';
import Settings from './Settings';
import Stack from './Stack';
import { loadSkills, type SkillId, saveSkills } from './skillset';
import { ToastLayer } from './ui';
import './app.css';

/**
 * 登录后的外壳：整体布局照居民端演示页（web/resident/src/demo/）——首页是 AI 店长对话，左边抽屉放通知和常用应用，
 * 底部五个标签（首页、经营、技能、数据、我的），二级页从右边推进来。居民端的相册、绘画、报修、快递这些换成
 * 商户用的 AI 营销、接单、接单分析、经营报告、销售数据。pages/ 目录登记的页面（nav.ts）放进二级页。
 */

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

export default function Shell() {
  useVisualViewport();
  useGlassPress();
  const { me } = useSession();
  const owner = me.user.role === 'owner';
  const stores = me.merchant.store_list;
  const shop = stores.length === 1 ? stores[0].name : me.merchant.name;
  const [demo, setDemo] = useState<DemoData | null>(null);
  const [settings, setSettings] = useState(false);
  const [skills, setSkills] = useState(loadSkills);

  // 接单演示数据按本店的真实商品和价格生成；店员看不了商品，按经营类别给一份
  useEffect(() => {
    const build = (products: [string, number][] | null) =>
      setDemo(buildDemo(me.merchant.id, me.merchant.category, products, stores[0]?.hours));
    if (!owner) {
      build(null);
      return;
    }
    api<MarketingMeta>('/api/merchant/marketing/meta').then(
      (m) => build(m.products.filter((p) => p.price_fen !== null).map((p) => [p.name, (p.price_fen ?? 0) / 100])),
      () => build(null),
    );
  }, [me.merchant.id, me.merchant.category, owner, stores]);

  const setSkill = useCallback((id: SkillId, on: boolean) => {
    setSkills((old) => {
      const next = { ...old, [id]: on };
      saveSkills(next);
      return next;
    });
  }, []);
  const setOrderStatus = useCallback((id: number, status: OrderStatus) => {
    setDemo((d) => d && { ...d, orders: d.orders.map((o) => (o.id === id ? { ...o, status } : o)) });
  }, []);

  const home = useMemo<HomeState>(
    () => ({
      me,
      shop,
      owner,
      demo,
      setOrderStatus,
      skills,
      setSkill,
      openSettings: () => setSettings(true),
    }),
    [me, shop, owner, demo, setOrderStatus, skills, setSkill],
  );

  return (
    <HomeCtx.Provider value={home}>
      <ToastLayer>
        <div className="dm">
          <Stack />
          {settings && <Settings onClose={() => setSettings(false)} />}
        </div>
      </ToastLayer>
    </HomeCtx.Provider>
  );
}
