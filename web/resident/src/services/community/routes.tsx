import { Navigate, Route, Routes } from 'react-router-dom';
import { NavBar } from '../../components';
import { Hub } from './Hub';
import Bill from './pages/Bill';
import Compose from './pages/Compose';
import Me from './pages/Me';
import Post from './pages/Post';
import Review from './pages/Review';
import Shop from './pages/Shop';
import Thread from './pages/Thread';
import './community.css';

/**
 * 邻里社区（D-118）：/s/community/ 三个入口（帖子、求助、附近），post/:id 帖子或求助详情，new?kind= 发帖、求助，
 * thread/:id 求助私信，me 我的社区，shop/:id 店铺，shop/:id/pay 买单，review/:orderId 写评价。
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
      <Route path="*" element={<Navigate to="/s/community/" replace />} />
    </Routes>
  );
}
