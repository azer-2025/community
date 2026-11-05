import { type ComponentType, type LazyExoticComponent, lazy, Suspense } from 'react';
import { Navigate } from 'react-router-dom';
import { ErrorBoundary, Loading } from '../components';
import type { Service } from '../services';
import { useSession } from './session';

const pages = new Map<string, LazyExoticComponent<ComponentType>>();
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
      <Suspense
        fallback={
          <div className="r-page">
            <Loading />
          </div>
        }
      >
        <Page />
      </Suspense>
    </ErrorBoundary>
  );
}
