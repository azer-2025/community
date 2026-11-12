import { Route, Routes } from 'react-router-dom';
import './shops.css';
import Home from './pages/Home';
import OrderPage from './pages/Order';
import Orders from './pages/Orders';
import PostPage from './pages/PostPage';
import StorePage from './pages/Store';

/**
 * 周边好店（B，D-215）：附近的店 → 店里选商品 → 下单（到店自提或送货上门，到店 / 送到时付款）→ 我的订单。
 * 商户发布的营销内容（D-216）：首页「店铺动态」、店里的动态、全文页；「接收周边商户消息」开关和推给我的。
 */
export default function ShopsRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="store/:id" element={<StorePage />} />
      <Route path="orders" element={<Orders />} />
      <Route path="orders/:id" element={<OrderPage />} />
      <Route path="post/:id" element={<PostPage />} />
    </Routes>
  );
}
