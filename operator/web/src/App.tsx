import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loading, ToastHost } from './components/ui';
import { HOME } from './nav';
import { SessionGate, useSession } from './session';
import Login from './shell/Login';
import Shell from './shell/Shell';

// 全项目统筹 + 七个业务运营板块
const Overview = lazy(() => import('./pages/biz/Overview'));
const Profit = lazy(() => import('./pages/biz/finance/Profit'));
const Settlement = lazy(() => import('./pages/biz/finance/Settlement'));
const PartnerPortal = lazy(() => import('./pages/biz/finance/PartnerPortal'));
// 服务商端（/p/，D-230）：服务商手机上用，单独登录，不进运营后台的外壳
const PartnerApp = lazy(() => import('./partner/PartnerApp'));
const Channels = lazy(() => import('./pages/biz/user/Channels'));
const Growth = lazy(() => import('./pages/biz/user/Growth'));
const Complaints = lazy(() => import('./pages/biz/user/Complaints'));
const Messages = lazy(() => import('./pages/biz/user/Messages'));
const Pricing = lazy(() => import('./pages/biz/product/Pricing'));
const Members = lazy(() => import('./pages/biz/product/Members'));
const ShopCoupons = lazy(() => import('./pages/biz/product/ShopCoupons'));
const ServiceMenu = lazy(() => import('./pages/biz/product/ServiceMenu'));
const Campaigns = lazy(() => import('./pages/biz/product/Campaigns'));
const Satisfaction = lazy(() => import('./pages/biz/product/Satisfaction'));
const Onboarding = lazy(() => import('./pages/biz/service/Onboarding'));
const Qualification = lazy(() => import('./pages/biz/service/Qualification'));
const AccessConfig = lazy(() => import('./pages/biz/service/AccessConfig'));
const Dispatch = lazy(() => import('./pages/biz/service/Dispatch'));
const Sla = lazy(() => import('./pages/biz/service/Sla'));
const ServiceComplaints = lazy(() => import('./pages/biz/service/ServiceComplaints'));
const Listing = lazy(() => import('./pages/biz/eco/Listing'));
const Developers = lazy(() => import('./pages/biz/eco/Developers'));
const RevenueShare = lazy(() => import('./pages/biz/eco/RevenueShare'));
const Eval = lazy(() => import('./pages/biz/eco/Eval'));
const ModelRelease = lazy(() => import('./pages/biz/model/ModelRelease'));
const AuthAudit = lazy(() => import('./pages/biz/model/AuthAudit'));
const DataProducts = lazy(() => import('./pages/biz/model/DataProducts'));
const DataAssets = lazy(() => import('./pages/biz/model/DataAssets'));
const TokenPricing = lazy(() => import('./pages/biz/compute/TokenPricing'));
const Quota = lazy(() => import('./pages/biz/compute/Quota'));
const IdleMarket = lazy(() => import('./pages/biz/compute/IdleMarket'));
const Utilization = lazy(() => import('./pages/biz/compute/Utilization'));
const Ledger = lazy(() => import('./pages/biz/device/Ledger'));
const Activation = lazy(() => import('./pages/biz/device/Activation'));
const Monitor = lazy(() => import('./pages/biz/device/Monitor'));
const AssetOwners = lazy(() => import('./pages/biz/device/AssetOwners'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const AgentList = lazy(() => import('./pages/agents/AgentList'));
const AgentNew = lazy(() => import('./pages/agents/AgentNew'));
const AgentDetail = lazy(() => import('./pages/agents/AgentDetail'));
const Templates = lazy(() => import('./pages/library/Templates'));
const Phrases = lazy(() => import('./pages/library/Phrases'));
const Docs = lazy(() => import('./pages/kb/Docs'));
const QaPage = lazy(() => import('./pages/kb/Qa'));
const Reviews = lazy(() => import('./pages/risk/Reviews'));
const Alerts = lazy(() => import('./pages/risk/Alerts'));
const Rules = lazy(() => import('./pages/risk/Rules'));
const Plans = lazy(() => import('./pages/risk/Plans'));
const FeedbackList = lazy(() => import('./pages/feedback/FeedbackList'));
const FeedbackTop = lazy(() => import('./pages/feedback/FeedbackTop'));
const Reports = lazy(() => import('./pages/Reports'));
const Communities = lazy(() => import('./pages/system/Communities'));
const Users = lazy(() => import('./pages/system/Users'));
const Audit = lazy(() => import('./pages/system/Audit'));
const Emergency = lazy(() => import('./pages/system/Emergency'));

const ROUTES: { path: string; module: string; el: React.ComponentType }[] = [
  { path: '/overview', module: 'dashboard', el: Overview },
  { path: '/finance/profit', module: 'finance', el: Profit },
  { path: '/finance/settle', module: 'finance', el: Settlement },
  { path: '/finance/partners', module: 'finance', el: PartnerPortal },
  { path: '/user/channels', module: 'users', el: Channels },
  { path: '/user/growth', module: 'users', el: Growth },
  { path: '/user/complaints', module: 'users', el: Complaints },
  { path: '/user/messages', module: 'users', el: Messages },
  { path: '/product/pricing', module: 'products', el: Pricing },
  { path: '/product/members', module: 'products', el: Members },
  { path: '/product/shop-coupons', module: 'products', el: ShopCoupons },
  { path: '/product/menu', module: 'products', el: ServiceMenu },
  { path: '/product/campaigns', module: 'products', el: Campaigns },
  { path: '/product/satisfaction', module: 'products', el: Satisfaction },
  { path: '/service/onboarding', module: 'services', el: Onboarding },
  { path: '/service/qualification', module: 'services', el: Qualification },
  { path: '/service/config', module: 'services', el: AccessConfig },
  { path: '/service/dispatch', module: 'services', el: Dispatch },
  { path: '/service/sla', module: 'services', el: Sla },
  { path: '/service/complaints', module: 'services', el: ServiceComplaints },
  { path: '/eco/listing', module: 'ecosystem', el: Listing },
  { path: '/eco/developers', module: 'ecosystem', el: Developers },
  { path: '/eco/share', module: 'ecosystem', el: RevenueShare },
  { path: '/eco/eval', module: 'ecosystem', el: Eval },
  { path: '/model/release', module: 'models', el: ModelRelease },
  { path: '/model/audit', module: 'models', el: AuthAudit },
  { path: '/data/products', module: 'models', el: DataProducts },
  { path: '/data/assets', module: 'models', el: DataAssets },
  { path: '/compute/pricing', module: 'compute', el: TokenPricing },
  { path: '/compute/quota', module: 'compute', el: Quota },
  { path: '/compute/idle', module: 'compute', el: IdleMarket },
  { path: '/compute/usage', module: 'compute', el: Utilization },
  { path: '/device/ledger', module: 'devices', el: Ledger },
  { path: '/device/activation', module: 'devices', el: Activation },
  { path: '/device/monitor', module: 'devices', el: Monitor },
  { path: '/device/owners', module: 'devices', el: AssetOwners },
  { path: '/dashboard', module: 'dashboard', el: Dashboard },
  { path: '/agents', module: 'agents', el: AgentList },
  { path: '/agents/new', module: 'agents', el: AgentNew },
  { path: '/agents/:id', module: 'agents', el: AgentDetail },
  { path: '/library/templates', module: 'agents', el: Templates },
  { path: '/library/phrases', module: 'agents', el: Phrases },
  { path: '/kb/docs', module: 'kb', el: Docs },
  { path: '/kb/qa', module: 'kb', el: QaPage },
  { path: '/risk/reviews', module: 'risk', el: Reviews },
  { path: '/risk/alerts', module: 'risk', el: Alerts },
  { path: '/risk/rules', module: 'risk', el: Rules },
  { path: '/risk/plans', module: 'risk', el: Plans },
  { path: '/feedback/list', module: 'feedback', el: FeedbackList },
  { path: '/feedback/top', module: 'feedback', el: FeedbackTop },
  { path: '/reports', module: 'reports', el: Reports },
  { path: '/system/communities', module: 'tenants', el: Communities },
  { path: '/system/users', module: 'tenants', el: Users },
  { path: '/system/audit', module: 'tenants', el: Audit },
  { path: '/system/emergency', module: 'emergency', el: Emergency },
];

function Routed() {
  const { me } = useSession();
  return (
    <Shell>
      <Suspense fallback={<Loading />}>
        <Routes>
          {ROUTES.filter((r) => me.modules.includes(r.module)).map((r) => (
            <Route key={r.path} path={r.path} element={<r.el />} />
          ))}
          <Route path="*" element={<Navigate to={HOME.path} replace />} />
        </Routes>
      </Suspense>
    </Shell>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/p/*"
          element={
            <Suspense fallback={<Loading />}>
              <PartnerApp />
            </Suspense>
          }
        />
        <Route
          path="*"
          element={
            <ToastHost>
              <SessionGate login={(done) => <Login done={done} />}>
                <Routed />
              </SessionGate>
            </ToastHost>
          }
        />
      </Routes>
    </BrowserRouter>
  );
}
