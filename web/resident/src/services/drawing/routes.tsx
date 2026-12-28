import { Navigate, Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import Animate from './pages/Animate';
import Avatar from './pages/Avatar';
import Card from './pages/Card';
import Home from './pages/Home';
import Print from './pages/Print';
import PrintDetail from './pages/PrintDetail';
import Prints from './pages/Prints';
import Work from './pages/Work';
import Works from './pages/Works';
import './drawing.css';

/**
 * AI 绘画（B2-43～B2-47、B3-31～B3-37）：/s/drawing/ 首页，avatar 卡通头像，card 节日贺卡，animate 画作变动画，
 * works 我的作品，works/:id 一件作品，print/:workId 冲印下单，prints 我的冲印，prints/:id 一张冲印单。
 */
export default function DrawingRoutes() {
  return (
    <div className="dr-scope">
      <Routes>
        <Route index element={<Home />} />
        <Route path="avatar" element={<Avatar />} />
        <Route path="card" element={<Card />} />
        <Route path="animate" element={<Animate />} />
        <Route path="works" element={<Works />} />
        <Route path="works/:id" element={<Work />} />
        <Route path="print/:id" element={<Print />} />
        <Route path="prints" element={<Prints />} />
        <Route path="prints/:id" element={<PrintDetail />} />
        <Route path="*" element={<Navigate to="/s/drawing/" replace />} />
      </Routes>
    </div>
  );
}
