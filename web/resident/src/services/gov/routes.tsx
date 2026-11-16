import { Route, Routes } from 'react-router-dom';
import './gov.css';
import Home from './pages/Home';
import NoticeDetail from './pages/NoticeDetail';
import Notices from './pages/Notices';
import Policy from './pages/Policy';
import Report from './pages/Report';
import ReportDetail from './pages/ReportDetail';
import Volunteer from './pages/Volunteer';
import VolunteerDetail from './pages/VolunteerDetail';

/**
 * 社区治理（D-147）：首页四个入口 → 随手拍报事（我要报 / 我报的 / 大家报的，详情看进度）、社区公告（公告 / 活动）、
 * 政策问答（AI 结合惠民政策库，点政策卡片进 /s/policy/p/<编号>）、志愿服务（招募中 / 我的志愿）。
 * 进度站内信链到 /s/gov/report/<编号>。
 */
export default function GovRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="report" element={<Report />} />
      <Route path="report/:id" element={<ReportDetail />} />
      <Route path="notices" element={<Notices />} />
      <Route path="notices/:id" element={<NoticeDetail />} />
      <Route path="policy" element={<Policy />} />
      <Route path="volunteer" element={<Volunteer />} />
      <Route path="volunteer/:id" element={<VolunteerDetail />} />
    </Routes>
  );
}
