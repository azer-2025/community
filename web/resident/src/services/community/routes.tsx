import { lazy } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { TabBar } from '../../demo/TabBar';
import Course from './opc/Course';
import Join from './opc/Join';
import Studio from './opc/Studio';
import AiDraft from './pages/AiDraft';
import Bill from './pages/Bill';
import CommunityReport from './pages/CommunityReport';
import CommunityReview from './pages/CommunityReview';
import Compose from './pages/Compose';
import EventDetail from './pages/EventDetail';
import EventNew from './pages/EventNew';
import CommunityHome from './pages/Home';
import ItemChat from './pages/ItemChat';
import ItemDetail from './pages/ItemDetail';
import ItemNew from './pages/ItemNew';
import ItemOrders from './pages/ItemOrders';
import Me from './pages/Me';
import Messages from './pages/Messages';
import MyCommunity from './pages/MyCommunity';
import Post from './pages/Post';
import Review from './pages/Review';
import Shop from './pages/Shop';
import TalentApply from './pages/TalentApply';
import TalentOrders from './pages/TalentOrders';

const TalentChat = lazy(() => import('./pages/TalentChat'));
const Favorites = lazy(() => import('./pages/Favorites'));
const TalentBooking = lazy(() => import('./pages/TalentBooking'));

import TalentSlots from './pages/TalentSlots';
import Thread from './pages/Thread';
import './community.css';

/**
 * 邻里社区（D-118）：/s/community/ 五个入口（帖子、找人帮忙、接单赚钱、技能培训、附近），post/:id 帖子或需求详情，new?kind= 发帖、发需求，
 * thread/:id 需求私信，opc/ 下是接单赚钱的两页（D-140：手艺人主页 studio/:id、开主页 join）和技能培训的课程详情 course/:id（D-144；路径沿用 D-124 的 opc，居民看不到），
 * me 我的社区，shop/:id 店铺，shop/:id/pay 买单，review/:orderId 写评价。
 * 演示页底部菜单的「社区」也是这个 Hub（demo/Community.tsx）。
 */
export default function CommunityRoutes() {
  const location = useLocation();
  return (
    <div className="sq-fade" key={location.pathname}>
      <Routes>
        <Route
          index
          element={
            <div className="r-page">
              <CommunityHome />
              <div className="sq-nav">
                <TabBar active={1} home={false} standalone />
              </div>
            </div>
          }
        />
        <Route path="events" element={<Navigate to="/demo/community" replace />} />
        <Route path="messages" element={<Messages />} />
        <Route path="mine" element={<MyCommunity />} />
        <Route path="review" element={<CommunityReview />} />
        <Route path="report" element={<CommunityReport />} />
        <Route path="ai-draft" element={<AiDraft />} />
        <Route path="events/:id" element={<EventDetail />} />
        <Route path="events/new" element={<EventNew />} />
        <Route path="items" element={<Navigate to="/demo/community" replace />} />
        <Route path="items/new" element={<ItemNew />} />
        <Route path="items/:id/chat" element={<ItemChat />} />
        <Route path="items/:id/edit" element={<ItemNew />} />
        <Route path="items/:id" element={<ItemDetail />} />
        <Route path="item-orders" element={<ItemOrders />} />
        <Route path="favorites" element={<Favorites />} />
        <Route path="talents" element={<Navigate to="/demo/community" replace />} />
        <Route path="talents/apply" element={<TalentApply />} />
        <Route path="talents/orders" element={<TalentOrders />} />
        <Route path="talents/orders/:id/chat" element={<TalentChat />} />
        <Route path="talents/bookings/:id" element={<TalentBooking />} />
        <Route path="talents/slots" element={<TalentSlots />} />
        <Route path="post/:id" element={<Post />} />
        <Route path="new" element={<Compose />} />
        <Route path="thread/:id" element={<Thread />} />
        <Route path="me" element={<Me />} />
        <Route path="shop/:id" element={<Shop />} />
        <Route path="shop/:id/pay" element={<Bill />} />
        <Route path="review/:orderId" element={<Review />} />
        <Route path="opc/studio/:id" element={<Studio />} />
        <Route path="opc/join" element={<Join />} />
        <Route path="opc/course/:id" element={<Course />} />
        <Route path="*" element={<Navigate to="/s/community/" replace />} />
      </Routes>
    </div>
  );
}
