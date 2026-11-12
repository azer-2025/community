import { Navigate, Route, Routes } from 'react-router-dom';
import { KidsClock } from '../../kids/KidsClock';
import { useSession } from '../../shell/session';
import Home from './pages/Home';
import ParentPage from './pages/Parent';
import Records, { RecordView } from './pages/Records';
import Result from './pages/Result';
import Write from './pages/Write';
import '../../kids/kids.css';
import './essay.css';

/**
 * 作文批改（D-135，docs/rules/kids_learning.md「作文批改」）。
 * 儿童模式下：拍作文或直接输入 → 后台批改 → 逐段点评、错别字病句、分数档、参考范文；批改记录。
 * 家长打开：孩子的批改记录、在这台手机上开启儿童模式。
 */
export default function EssayRoutes() {
  const { kids } = useSession();
  if (kids)
    return (
      <KidsClock>
        <Routes>
          <Route index element={<Home />} />
          <Route path="new" element={<Write />} />
          <Route path="r/:id" element={<Result />} />
          <Route path="*" element={<Navigate to="/s/essay/" replace />} />
        </Routes>
      </KidsClock>
    );
  return (
    <Routes>
      <Route index element={<ParentPage />} />
      <Route path="child/:id" element={<Records />} />
      <Route path="child/:id/r/:rid" element={<RecordView />} />
      <Route path="*" element={<Navigate to="/s/essay/" replace />} />
    </Routes>
  );
}
