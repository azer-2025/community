import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useResidentToken } from './api/client';
import { ToastHost } from './components';
import DemoSkeleton from './demo/Skeleton';
import { SERVICES } from './services';
import { DrawerProvider } from './shell/drawer/Drawer';
import ServiceHost from './shell/ServiceHost';
import { NotForKids, SessionProvider, useSession } from './shell/session';

// 组件样例页只在本地开发时有（npm run dev 后打开 /r/ui），不打进正式包
const UiKit = import.meta.env.DEV ? lazy(() => import('./shell/UiKit')) : null;
// 居民端主壳（src/demo/）：成人模式下统一承载 /demo/* 与 /s/* 推拉导航栈，保持底页滚动位置与跟手侧滑返回
const Demo = lazy(() => import('./demo/DemoApp'));

/** 儿童模式只能用标了 kids 的服务，回「首页」就是进第一个儿童服务（成长伙伴） */
const KIDS_HOME = SERVICES.find((s) => s.kids)?.path ?? '/s/study/';
const VAULT_SERVICE = SERVICES.find((s) => s.dir === 'vault');

/** /r/ 没有页面：居民首页是 /r/demo/，儿童模式进成长伙伴。各服务「回首页」都 navigate('/')，在这里统一分流 */
function Landing() {
  const { kids } = useSession();
  return <Navigate to={kids ? KIDS_HOME : '/demo/'} replace />;
}

function AppRoutes() {
  const residentToken = useResidentToken();
  const { kids } = useSession();

  if (kids) {
    return (
      <Routes key={`${residentToken}:kids`}>
        <Route index element={<Landing />} />
        {SERVICES.filter((s) => s.kids).map((s) => (
          <Route key={s.dir} path={`s/${s.dir}/*`} element={<ServiceHost service={s} />} />
        ))}
        <Route path="*" element={<Landing />} />
      </Routes>
    );
  }

  return (
    <Routes key={`${residentToken}:adult`}>
      <Route index element={<Landing />} />
      {VAULT_SERVICE && <Route path="s/vault/emergency/*" element={<ServiceHost service={VAULT_SERVICE} />} />}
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
      <Route
        path="*"
        element={
          <NotForKids>
            <Suspense fallback={<DemoSkeleton />}>
              <Demo />
            </Suspense>
          </NotForKids>
        }
      />
    </Routes>
  );
}

/**
 * 路由（docs/frontend.md 第 4 节）。首页（管家）、服务、社区、我的以及各 /s/<目录名>/ 服务
 * 在成人模式下共用同一套 iOS 推拉导航栈，新加服务只加在 services/<目录名>/manifest.ts，不改本文件。
 */
export default function App() {
  return (
    <SessionProvider>
      <ToastHost>
        <DrawerProvider>
          <AppRoutes />
        </DrawerProvider>
      </ToastHost>
    </SessionProvider>
  );
}
