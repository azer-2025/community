import { Navigate, Route, Routes } from 'react-router-dom';
import { NavBar } from '../../components';
import { Hub } from './Hub';
import Events from './opc/Events';
import Join from './opc/Join';
import Policies from './opc/Policies';
import Space from './opc/Space';
import Studio from './opc/Studio';
import Studios from './opc/Studios';
import Bill from './pages/Bill';
import Compose from './pages/Compose';
import Me from './pages/Me';
import Post from './pages/Post';
import Review from './pages/Review';
import Shop from './pages/Shop';
import Thread from './pages/Thread';
import './community.css';

/**
 * 邻里社区（D-118）：/s/community/ 三个入口（帖子、社区OPC、附近），post/:id 帖子或需求详情，new?kind= 发帖、发需求，
 * thread/:id 需求私信，opc/ 下是社区OPC 的各页（D-124：主理人、入驻、工位、活动、扶持政策），me 我的社区，shop/:id 店铺，shop/:id/pay 买单，review/:orderId 写评价。
 * 演示页底部菜单的「社区」也是这个 Hub（demo/Community.tsx）。
 */
export default function CommunityRoutes() {
  return (
    <Routes>
      <Route
        index
        element={
          <div className="r-page">
            <NavBar title="邻里社区" />
            <Hub />
          </div>
        }
      />
      <Route path="post/:id" element={<Post />} />
      <Route path="new" element={<Compose />} />
      <Route path="thread/:id" element={<Thread />} />
      <Route path="me" element={<Me />} />
      <Route path="shop/:id" element={<Shop />} />
      <Route path="shop/:id/pay" element={<Bill />} />
      <Route path="review/:orderId" element={<Review />} />
      <Route path="opc/studios" element={<Studios />} />
      <Route path="opc/studio/:id" element={<Studio />} />
      <Route path="opc/join" element={<Join />} />
      <Route path="opc/space" element={<Space />} />
      <Route path="opc/events" element={<Events />} />
      <Route path="opc/policy" element={<Policies />} />
      <Route path="*" element={<Navigate to="/s/community/" replace />} />
    </Routes>
  );
}
