import { Route, Routes } from 'react-router-dom';
import './writing.css';
import './work/work-controls.css';
import './work/work.css';
import History from './pages/History';
import Home from './pages/Home';
import Result from './pages/Result';
import WorkHistory from './work/History';
import Work from './work/Home';
import WorkResult from './work/Result';

/** 写作翻译（D-136）：首页三种模式（写作、翻译含拍照、润色校对）、结果页（复制、标出改动）、历史记录。 */
export default function WritingRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="work" element={<Work />} />
      <Route path="work/history" element={<WorkHistory />} />
      <Route path="work/r/:id" element={<WorkResult />} />
      <Route path="r/:id" element={<Result />} />
      <Route path="history" element={<History />} />
    </Routes>
  );
}
