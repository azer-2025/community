import { Navigate, Route, Routes } from 'react-router-dom';
import Devices from './pages/Devices';
import EventDetail from './pages/EventDetail';
import Events from './pages/Events';
import Home from './pages/Home';
import './security.css';

/**
 * 家庭安防（A3-61、A3-62，D-104、D-137）：/s/security/ 布防撤防、设备、最近事件（演示环境能模拟一个事件），
 * devices 设备列表与绑定，events 事件时间线，events/:id 事件详情（截图、已处理 / 误报、AI 看图说明；告警站内信链到这里）。
 * 只收设备的事件和一张截图，不看实时画面（视频不出家门）。
 */
export default function SecurityRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="devices" element={<Devices />} />
      <Route path="events" element={<Events />} />
      <Route path="events/:id" element={<EventDetail />} />
      <Route path="*" element={<Navigate to="/s/security/" replace />} />
    </Routes>
  );
}
