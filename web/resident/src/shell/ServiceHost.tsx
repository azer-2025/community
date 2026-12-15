import { type ComponentType, type LazyExoticComponent, lazy, Suspense } from 'react';
import { Navigate } from 'react-router-dom';
import { ErrorBoundary } from '../components';
import type { Service } from '../services';
import { useSession } from './session';

const pages = new Map<string, ComponentType | LazyExoticComponent<ComponentType>>();

/** 服务目录点按后才加载。已到达的组件直接挂载，不再闪一次 Suspense 占位；深链仍按需 lazy。 */
export async function preloadService(s: Service) {
  if (pages.has(s.dir)) return;
  const module = await s.load();
  if (!pages.has(s.dir)) pages.set(s.dir, module.default);
}

function pageOf(s: Service) {
  let page = pages.get(s.dir);
  if (!page) {
    page = lazy(s.load);
    pages.set(s.dir, page);
  }
  return page;
}

/**
 * 挂载一个服务的路由（/s/<目录名>/*）：进来时才下载本服务的代码。
 * 儿童模式下没标 kids 的服务，直接打开链接也回首页，不只是藏起入口（docs/frontend.md 第 5 节）。
 */
export default function ServiceHost({ service }: { service: Service }) {
  const { kids } = useSession();
  if (kids && !service.kids) return <Navigate to="/" replace />;
  const Page = pageOf(service);
  return (
    <ErrorBoundary key={service.dir}>
      <Suspense fallback={<CodeLoading />}>
        <Page />
      </Suspense>
    </ErrorBoundary>
  );
}

/**
 * 本服务的代码还在下（通常一眨眼）：只画所有服务页都有的顶栏，内容区留底色（D-142）。
 * 不拿通用的列表骨架凑——每页的骨架由那一页自己画，代码一到就接上。
 */
function CodeLoading() {
  return (
    <div className="r-page" role="status" aria-label="加载中">
      <div className="r-nav" />
    </div>
  );
}
