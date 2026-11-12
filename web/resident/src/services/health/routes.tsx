import { Route, Routes } from 'react-router-dom';
import './health.css';
import Appts from './pages/Appts';
import Ask from './pages/Ask';
import Book from './pages/Book';
import Home from './pages/Home';
import Records from './pages/Records';

/** AI 问诊（A，D-102、D-122）：首页（同意弹窗）、症状自查、预约挂号、我的预约、问诊记录与设置（授权家庭医生、撤回同意）。 */
export default function HealthRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="ask" element={<Ask />} />
      <Route path="book" element={<Book />} />
      <Route path="appts" element={<Appts />} />
      <Route path="records" element={<Records />} />
    </Routes>
  );
}
