import { type ComponentType, type LazyExoticComponent, lazy, Suspense } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { Loading } from '../components';
import { canSee, type Service, visibleChildren } from '../services';
import { useSession } from '../session';
import ErrorBoundary from './ErrorBoundary';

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
 * 挂载一个服务（/s/<目录名>/*）：进来时才下载本服务的代码。没权限的角色直接打开链接也回首页，
 * 不只是藏起菜单；有子菜单的服务，打开服务根地址进第一个能看的子页面，打开看不了的子页面也回去。
 */
export default function ServiceHost({ service }: { service: Service }) {
  const { member } = useSession().me;
  const { pathname } = useLocation();
  if (!canSee(service, member.role)) return <Navigate to="/" replace />;
  if (service.children) {
    const sub = pathname.slice(service.path.length).split('/')[0];
    const allowed = visibleChildren(service, member.role);
    const child = service.children.find((c) => c.path === sub);
    if (!child || !allowed.includes(child)) return <Navigate to={`${service.path}${allowed[0].path}`} replace />;
  }
  const Page = pageOf(service);
  return (
    <ErrorBoundary key={service.dir}>
      <Suspense fallback={<Loading />}>
        <Page />
      </Suspense>
    </ErrorBoundary>
  );
}
