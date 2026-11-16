import { Route, Routes } from 'react-router-dom';
import './jobs.css';
import Applications from './pages/Applications';
import Home from './pages/Home';
import Interviews from './pages/Interviews';
import JobDetail from './pages/JobDetail';
import Resume from './pages/Resume';
import ReviewView from './pages/ReviewView';
import Session from './pages/Session';

/**
 * 求职（D-136，后端 /api/career）：岗位列表、岗位详情与投递、我的简历（填写、拍照识别、AI 优化）、优化结果、
 * 我的投递、模拟面试（选岗位、逐题问答、总评）。
 */
export default function JobsRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="j/:id" element={<JobDetail />} />
      <Route path="resume" element={<Resume />} />
      <Route path="review/:id" element={<ReviewView />} />
      <Route path="apply" element={<Applications />} />
      <Route path="interview" element={<Interviews />} />
      <Route path="interview/:id" element={<Session />} />
    </Routes>
  );
}
