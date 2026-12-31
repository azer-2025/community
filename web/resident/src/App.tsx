import { lazy, Suspense, useEffect } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { onUnauthorized, useKidsToken, useResidentToken } from './api/client';
import { ToastHost } from './components';
import DemoSkeleton from './demo/Skeleton';
import { I18nAutoTranslate } from './i18n/I18nAutoTranslate';
import { KidsBottomTabBar } from './kids/KidsSwitch';
import { WechatPayReturn } from './pay/WechatPayReturn';
import { SERVICES } from './services';
import { LOGIN_PATH } from './services/bind/flow';
import CommunityPing from './services/community/CommunityPing';
import { isLocalFamilyBrowser } from './services/family-plan/local-browser';
import { DrawerProvider } from './shell/drawer/Drawer';
import { RouteStage } from './shell/RouteStage';
import ServiceHost from './shell/ServiceHost';
import { NotForKids, SessionProvider, useSession } from './shell/session';

const Points = lazy(() => import('./points/Wallet'));
const FamilyWeekPreview = lazy(() => import('./services/family-plan/FamilyWeekPreview'));
// 组件样例页只在本地开发时有（npm run dev 后打开 /r/ui），不打进正式包
const UiKit = import.meta.env.DEV ? lazy(() => import('./shell/UiKit')) : null;
// 居民端首页（src/demo/，地址 /r/demo/）。骨架（demo/Skeleton.tsx）很小，直接打进主包，首页代码下载期间就能显示
const Demo = lazy(() => import('./demo/DemoApp'));

/** 旧邀请、站内通知和已收藏的地址保留参数，进入同一套居民界面。 */
function ResidentRedirect({ from, to }: { from: string; to: string }) {
  const location = useLocation();
  return (
    <Navigate
      to={to + location.pathname.slice(from.length) + location.search + location.hash}
      state={location.state}
      replace
    />
  );
}

/** 儿童模式只能用标了 kids 的服务，回「首页」就是进第一个儿童服务（成长伙伴） */
const KIDS_HOME = SERVICES.find((s) => s.kids)?.path ?? '/s/study/';

/** /r/ 没有页面：居民首页是 /r/demo/，儿童模式进成长伙伴。各服务「回首页」都 navigate('/')，在这里统一分流 */
function Landing() {
  const { kids } = useSession();
  return <Navigate to={kids ? KIDS_HOME : '/demo/'} replace />;
}

function AppRoutes() {
  const residentToken = useResidentToken();
  const { kids } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  useEffect(
    () =>
      onUnauthorized(() => {
        if (location.pathname.startsWith(LOGIN_PATH)) return;
        const next = `${location.pathname}${location.search}`;
        navigate(`${LOGIN_PATH}?next=${encodeURIComponent(next)}`, { replace: true });
      }),
    [location.pathname, location.search, navigate],
  );
  return (
    <RouteStage>
      <Routes key={`${residentToken}:${kids ? 'kids' : 'adult'}`}>
        <Route index element={<Landing />} />
        <Route
          path="s/bind/*"
          element={
            <NotForKids>
              <ResidentRedirect from="/s/bind" to="/demo/account" />
            </NotForKids>
          }
        />
        <Route
          path="s/elder/*"
          element={
            <NotForKids>
              <ResidentRedirect from="/s/elder" to="/demo/elder" />
            </NotForKids>
          }
        />
        <Route
          path="s/inbox/*"
          element={
            <NotForKids>
              <ResidentRedirect from="/s/inbox" to="/demo/inbox" />
            </NotForKids>
          }
        />
        {SERVICES.filter((s) => !['bind', 'elder', 'inbox'].includes(s.dir)).map((s) => (
          <Route key={s.dir} path={`s/${s.dir}/*`} element={<ServiceHost service={s} />} />
        ))}
        <Route
          path="demo/*"
          element={
            <NotForKids>
              <Suspense fallback={<DemoSkeleton />}>
                <Demo />
              </Suspense>
            </NotForKids>
          }
        />
        <Route
          path="points"
          element={
            <NotForKids>
              <Suspense fallback={<DemoSkeleton />}>
                <Points />
              </Suspense>
            </NotForKids>
          }
        />
        {UiKit && (
          <Route
            path="ui"
            element={
              <NotForKids>
                <Suspense fallback={null}>
                  <UiKit />
                </Suspense>
              </NotForKids>
            }
          />
        )}
        <Route path="*" element={<Landing />} />
      </Routes>
    </RouteStage>
  );
}

/**
 * 路由（docs/frontend.md 第 4 节）。首页（管家）、服务、社区、我的都在 /demo/*（src/demo/）；
 * 各服务由 services.ts 自动生成 /s/<目录名>/，新加服务不改本文件，入口加在 demo/ui.tsx 的 SERVICE_GROUPS。
 */
export default function App() {
  const { pathname } = useLocation();
  const kidsToken = useKidsToken();
  // Only the synthetic, read-only board can run outside the authenticated shell.
  if (!kidsToken && isLocalFamilyBrowser() && /^\/s\/family-plan\/preview\/?$/.test(pathname)) {
    return (
      <Suspense fallback={<DemoSkeleton />}>
        <FamilyWeekPreview />
      </Suspense>
    );
  }
  return (
    <SessionProvider>
      <ToastHost>
        <DrawerProvider>
          <AppRoutes />
          <I18nAutoTranslate />
          <WechatPayReturn />
          <KidsBottomTabBar />
          <CommunityPing />
        </DrawerProvider>
      </ToastHost>
    </SessionProvider>
  );
}
