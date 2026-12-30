import { Route, Routes } from 'react-router-dom';
import './writing.css';
import './work/work-hub.css';
import History from './pages/History';
import Home from './pages/Home';
import Result from './pages/Result';
import WorkNotes from './work/Notes';
import WorkSchedule from './work/Schedule';
import WorkVault from './work/Vault';

/** 写作翻译与纯个人工作助手（4 件套）：个人日程待办 / 职场写作翻译 / 会议纪要速记 / 个人资料库。 */
export default function WritingRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="work" element={<Home title="职场写作翻译" />} />
      <Route path="work/schedule" element={<WorkSchedule />} />
      <Route path="work/notes" element={<WorkNotes />} />
      <Route path="work/vault" element={<WorkVault />} />
      <Route path="r/:id" element={<Result />} />
      <Route path="history" element={<History />} />
    </Routes>
  );
}
