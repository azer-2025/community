import { Navigate, Route, Routes } from 'react-router-dom';
import { useSession } from '../../shell/session';
import { KidsClock } from './clock';
import Chat from './pages/Chat';
import ChildForm from './pages/ChildForm';
import ChildView from './pages/ChildView';
import Explain from './pages/Explain';
import Kids from './pages/Kids';
import Parent from './pages/Parent';
import ParentQuestion from './pages/ParentQuestion';
import Report from './pages/Report';
import Wrong, { ParentWrong, ParentWrongChild } from './pages/Wrong';
import './study.css';

/**
 * 成长伙伴（docs/rules/children.md，D-232）。
 * 家长打开：建儿童档案、开启儿童模式（B2-52），查看学习情况和控制时长（B4-44、B4-45）、周报（B5-45）。
 * 儿童模式下打开：拍题或打字问 → 讲题对话（B3-49）、错题本（B4-42）、知识点讲解（B5-46），全程计时（B3-52）。
 */
export default function StudyRoutes() {
  const { kids } = useSession();
  if (kids)
    return (
      <KidsClock>
        <Routes>
          <Route index element={<Kids />} />
          <Route path="q/:id" element={<Chat />} />
          <Route path="wrong" element={<Wrong />} />
          <Route path="explain" element={<Explain />} />
          <Route path="*" element={<Navigate to="/s/study/" replace />} />
        </Routes>
      </KidsClock>
    );
  return (
    <Routes>
      <Route index element={<Parent />} />
      <Route path="wrong" element={<ParentWrong />} />
      <Route path="wrong/:id" element={<ParentWrongChild />} />
      <Route path="new" element={<ChildForm />} />
      <Route path="child/:id" element={<ChildView />} />
      <Route path="child/:id/q/:qid" element={<ParentQuestion />} />
      <Route path="child/:id/report/:rid" element={<Report />} />
      <Route path="*" element={<Navigate to="/s/study/" replace />} />
    </Routes>
  );
}
