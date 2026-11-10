import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { ComingSoon, PageLoading, ToastHost } from './components';
import DemoSkeleton from './demo/Skeleton';
import { SERVICES } from './services';
import Home from './shell/Home';
import ServiceHost from './shell/ServiceHost';
import { NotForKids, SessionProvider } from './shell/session';
import TabLayout from './shell/TabLayout';

// 组件样例页只在本地开发时有（npm run dev 后打开 /r/ui），不打进正式包
const UiKit = import.meta.env.DEV ? lazy(() => import('./shell/UiKit')) : null;
// 手机端演示页（A 的 a/resident-demo，src/demo/）：后端演示接口只在 DEV_MODE=1 时有，演示结束连同这一行、
// 顶上 DemoSkeleton 的 import 删掉。骨架（demo/Skeleton.tsx）很小，直接打进主包，演示页代码下载期间就能显示
const Demo = lazy(() => import('./demo/DemoApp'));

/**
 * 路由（docs/frontend.md 第 4 节）。底部导航和公众号菜单直接打开的页面写在这里；
 * 首页宫格里的服务由 services.ts 自动生成 /s/<目录名>/，新加服务不改本文件。
 * 还没做的固定页面先显示「还在准备中」，做好后把 element 换成 pages/<功能>/ 里的页面。
 */
export default function App() {
  return (
    <SessionProvider>
      <ToastHost>
        <Routes>
          <Route element={<TabLayout />}>
            <Route index element={<Home />} />
            <Route
              path="chat"
              element={
                <NotForKids>
                  <ComingSoon title="管家" back={false} />
                </NotForKids>
              }
            />
            <Route
              path="mine"
              element={
                <NotForKids>
                  <ComingSoon title="我的" back={false} />
                </NotForKids>
              }
            />
          </Route>
          <Route
            path="tickets/*"
            element={
              <NotForKids>
                <ComingSoon title="我的工单" />
              </NotForKids>
            }
          />
          <Route
            path="repair"
            element={
              <NotForKids>
                <ComingSoon title="报修" />
              </NotForKids>
            }
          />
          <Route
            path="notices/*"
            element={
              <NotForKids>
                <ComingSoon title="社区通知" />
              </NotForKids>
            }
          />
          <Route
            path="acts/*"
            element={
              <NotForKids>
                <ComingSoon title="社区活动" />
              </NotForKids>
            }
          />
          {SERVICES.map((s) => (
            <Route key={s.dir} path={`s/${s.dir}/*`} element={<ServiceHost service={s} />} />
          ))}
          <Route
            path="demo/*"
            element={
              <Suspense fallback={<DemoSkeleton />}>
                <Demo />
              </Suspense>
            }
          />
          {UiKit && (
            <Route
              path="ui"
              element={
                <Suspense fallback={<PageLoading />}>
                  <UiKit />
                </Suspense>
              }
            />
          )}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </ToastHost>
    </SessionProvider>
  );
}
