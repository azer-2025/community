import { Route, Routes } from 'react-router-dom';
import './jobs.css';
import Applications from './pages/Applications';
import Home from './pages/Home';
import Intent from './pages/Intent';
import Interviews from './pages/Interviews';
import JobDetail from './pages/JobDetail';
import Resume from './pages/Resume';
import ReviewView from './pages/ReviewView';
import Session from './pages/Session';

/**
 * 社区招聘（D-136、D-148，后端 /api/career）：社区发布的岗位（四类来源、零工兼职、本周新发布）、岗位详情与报名、
 * 我的简历（填写、拍照识别、AI 优化）、优化结果、我的投递（社区跟进进度）、登记求职意向、模拟面试（选岗位、逐题问答、总评）。
 */
export default function JobsRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="j/:id" element={<JobDetail />} />
      <Route path="resume" element={<Resume />} />
      <Route path="review/:id" element={<ReviewView />} />
      <Route path="apply" element={<Applications />} />
      <Route path="intent" element={<Intent />} />
      <Route path="interview" element={<Interviews />} />
      <Route path="interview/:id" element={<Session />} />
    </Routes>
  );
}
