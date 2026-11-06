import { Navigate, Route, Routes } from 'react-router-dom';
import Avatar from './pages/Avatar';
import Card from './pages/Card';
import Home from './pages/Home';
import Work from './pages/Work';
import Works from './pages/Works';
import './drawing.css';

/** AI 绘画（B2-43～B2-47）：/s/drawing/ 首页，avatar 卡通头像，card 节日贺卡，works 我的作品，works/:id 一件作品。 */
export default function DrawingRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="avatar" element={<Avatar />} />
      <Route path="card" element={<Card />} />
      <Route path="works" element={<Works />} />
      <Route path="works/:id" element={<Work />} />
      <Route path="*" element={<Navigate to="/s/drawing/" replace />} />
    </Routes>
  );
}
