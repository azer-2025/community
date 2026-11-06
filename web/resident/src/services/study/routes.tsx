import { Navigate, Route, Routes } from 'react-router-dom';
import { useSession } from '../../shell/session';
import ChildForm from './pages/ChildForm';
import Kids from './pages/Kids';
import Parent from './pages/Parent';
import './study.css';

/**
 * 成长伙伴（docs/rules/children.md）。家长打开：建儿童档案、在这台手机上开启儿童模式（B2-52）；
 * 儿童模式下打开：拍题、认题（B2-53），讲题对话在 B3-49。
 */
export default function StudyRoutes() {
  const { kids } = useSession();
  return (
    <Routes>
      <Route index element={kids ? <Kids /> : <Parent />} />
      {!kids && <Route path="new" element={<ChildForm />} />}
      <Route path="*" element={<Navigate to="/s/study/" replace />} />
    </Routes>
  );
}
