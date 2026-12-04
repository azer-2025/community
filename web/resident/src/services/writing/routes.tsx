import { Route, Routes } from 'react-router-dom';
import './writing.css';
import History from './pages/History';
import Home from './pages/Home';
import Result from './pages/Result';

/** 写作翻译（D-136）：首页三种模式（写作、翻译含拍照、润色校对）、结果页（复制、标出改动）、历史记录。 */
export default function WritingRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="work" element={<Home title="工作助手" />} />
      <Route path="r/:id" element={<Result />} />
      <Route path="history" element={<History />} />
    </Routes>
  );
}
