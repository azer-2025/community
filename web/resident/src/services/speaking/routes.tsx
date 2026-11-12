import { Navigate, Route, Routes } from 'react-router-dom';
import { KidsClock } from '../../kids/KidsClock';
import { useSession } from '../../shell/session';
import Home from './pages/Home';
import ParentPage from './pages/Parent';
import Practice from './pages/Practice';
import Records, { RecordView } from './pages/Records';
import '../../kids/kids.css';
import './speaking.css';

/**
 * 口语陪练（D-135，docs/rules/kids_learning.md「口语陪练」）。
 * 儿童模式下：选级别和场景 → 按住说话和角色英文对话 → 纠错打分 → 练习记录；计时和锁定和成长伙伴共用。
 * 家长打开：孩子的练习记录、在这台手机上开启儿童模式。
 */
export default function SpeakingRoutes() {
  const { kids } = useSession();
  if (kids)
    return (
      <KidsClock>
        <Routes>
          <Route index element={<Home />} />
          <Route path="p/:id" element={<Practice />} />
          <Route path="*" element={<Navigate to="/s/speaking/" replace />} />
        </Routes>
      </KidsClock>
    );
  return (
    <Routes>
      <Route index element={<ParentPage />} />
      <Route path="child/:id" element={<Records />} />
      <Route path="child/:id/p/:pid" element={<RecordView />} />
      <Route path="*" element={<Navigate to="/s/speaking/" replace />} />
    </Routes>
  );
}
