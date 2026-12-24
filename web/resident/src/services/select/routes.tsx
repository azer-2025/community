import { Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import './merchant-goods.css';
import './select.css';
import './select-apple.css';
import './storefront.css';
import Daily from './pages/Daily';
import Gift from './pages/Gift';
import GoodPage from './pages/Good';
import GroupDetail from './pages/GroupDetail';
import GroupNew from './pages/GroupNew';
import Groups from './pages/Groups';
import Home from './pages/Home';
import Orders from './pages/Orders';
import OriginDetail from './pages/OriginDetail';
import Origins from './pages/Origins';
import ProductPage from './pages/Product';

/** 社区优选（A，D-146）：首页、每日优选、产地溯源、拼团接龙、节日礼盒、商品详情、我的订单。 */
export default function SelectRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="daily" element={<Daily />} />
      <Route path="goods/:id" element={<GoodPage />} />
      <Route path="product/:id" element={<ProductPage />} />
      <Route path="origin" element={<Origins />} />
      <Route path="origin/:id" element={<OriginDetail />} />
      <Route path="group" element={<Groups />} />
      <Route path="group/new" element={<GroupNew />} />
      <Route path="group/:id" element={<GroupDetail />} />
      <Route path="gift" element={<Gift />} />
      <Route path="orders" element={<Orders />} />
    </Routes>
  );
}
