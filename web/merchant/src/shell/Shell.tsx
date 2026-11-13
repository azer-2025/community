import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError } from '../api/client';
import { putSkills } from '../api/merchant';
import { actOrder, type Board, getBoard, type OrderAction, type ShopOrder } from '../api/shop';
import { useSession } from '../session';
import { useGlassPress } from './glass';
import { HomeCtx, type HomeState } from './home';
import Settings from './Settings';
import Stack from './Stack';
import type { SkillId, SkillState } from './skillset';
import { ToastLayer, useToast } from './ui';
import './app.css';

/**
 * 登录后的外壳：整体布局照居民端演示页（web/resident/src/demo/）——首页是 AI 店长对话，左边抽屉放通知和常用应用，
 * 底部五个标签（首页、经营、技能、社区、我的），二级页从右边推进来。居民端的相册、绘画、报修、快递这些换成
 * 商户用的 AI 营销、接单、接单分析、经营报告、销售数据。pages/ 目录登记的页面（nav.ts）放进二级页。
 */

const POLL_MS = 15_000;

/** 叮一声：用 Web Audio 现做，不带音频文件；浏览器没开声音权限（还没点过页面）时静默失败 */
function ding() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.25, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.6);
    o.onended = () => ctx.close();
  } catch {
    // 没有 Web Audio 的浏览器：只震动、弹字
  }
}

/** 来了新的待接单：弹一句、响一声、手机震一下（第一次读到的不算）。「设置 → 通知」关了新订单提醒就都不做 */
function NewOrders({ board }: { board: Board | null }) {
  const toast = useToast();
  const { me } = useSession();
  const on = me.user.notify.orders;
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    if (!board) return;
    const fresh = board.orders.filter((o) => o.status === 'new');
    if (seen.current) {
      const added = fresh.filter((o) => !seen.current?.has(o.id));
      if (added.length && on) {
        toast(added.length === 1 ? `来新订单了：${added[0].no}` : `来了 ${added.length} 个新订单`);
        navigator.vibrate?.(200);
        ding();
      }
    }
    seen.current = new Set(board.orders.map((o) => o.id));
  }, [board, toast, on]);
  return null;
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

export default function Shell() {
  useVisualViewport();
  useGlassPress();
  const { me } = useSession();
  const owner = me.user.role === 'owner';
  const stores = me.merchant.store_list;
  const shop = stores.length === 1 ? stores[0].name : me.merchant.name;
  const [board, setBoard] = useState<Board | null>(null);
  const [boardError, setBoardError] = useState('');
  const [settings, setSettings] = useState(false);
  const [skills, setSkills] = useState(() => me.merchant.skills as SkillState);

  // 今天的订单：打开时读一次，之后每 15 秒、切回这个页面时再读，居民新下的单不用刷新就能看到；读不出来在页面上显示原因
  const load = useCallback(
    () =>
      getBoard().then(
        (b) => {
          setBoard(b);
          setBoardError('');
        },
        (e: unknown) => setBoardError(e instanceof ApiError ? e.message : String(e)),
      ),
    [],
  );
  useEffect(() => {
    load();
    const onShow = () => document.visibilityState === 'visible' && load();
    const timer = window.setInterval(onShow, POLL_MS);
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [load]);

  const setSkill = useCallback(async (id: SkillId, on: boolean) => {
    setSkills((old) => ({ ...old, [id]: on }));
    try {
      setSkills((await putSkills({ [id]: on })) as SkillState);
    } catch (e) {
      setSkills((old) => ({ ...old, [id]: !on }));
      throw e;
    }
  }, []);
  const act = useCallback(
    async (order: ShopOrder, action: OrderAction, reason = '') => {
      const next = await actOrder(order.id, action, reason);
      setBoard((b) => b && { ...b, orders: b.orders.map((o) => (o.id === next.id ? next : o)) });
      load(); // 汇总（营业额、接单用时）跟着变
      return next;
    },
    [load],
  );

  const home = useMemo<HomeState>(
    () => ({
      me,
      shop,
      owner,
      board,
      boardError,
      act,
      skills,
      setSkill,
      openSettings: () => setSettings(true),
    }),
    [me, shop, owner, board, boardError, act, skills, setSkill],
  );

  return (
    <HomeCtx.Provider value={home}>
      <ToastLayer>
        <div className="dm">
          <Stack />
          <NewOrders board={board} />
          {settings && <Settings onClose={() => setSettings(false)} />}
        </div>
      </ToastLayer>
    </HomeCtx.Provider>
  );
}
