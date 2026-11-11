import { Navigate, Route, Routes } from 'react-router-dom';
import Book from './pages/Book';
import Compare from './pages/Compare';
import Home from './pages/Home';
import Order from './pages/Order';
import Orders from './pages/Orders';
import './life.css';

/**
 * 生活服务（B1-34、B3-38～B3-41、B4-32、B4-33、B5-40、B5-41，D-115、D-216）：/s/life/ 首页，compare/:category 比一比，
 * book?service=&at= 预约（选时段、付款；生活服务 MCP 的预约草稿也打开这里），orders 我的订单，orders/:no 订单详情。
 */
export default function LifeRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="compare/:category" element={<Compare />} />
      <Route path="book" element={<Book />} />
      <Route path="orders" element={<Orders />} />
      <Route path="orders/:no" element={<Order />} />
      <Route path="*" element={<Navigate to="/s/life/" replace />} />
    </Routes>
  );
}
