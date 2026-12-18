import { Navigate, Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import './health.css';
import './health-apple.css';
import { BASE } from './api';
import Ask from './pages/Ask';
import Records from './pages/Records';

/** AI 问诊（A，D-102、D-122）：纯 AI 症状自查与分诊台（不接入真实医院挂号），含问诊记录与隐私设置。 */
export default function HealthRoutes() {
  return (
    <Routes>
      <Route index element={<Ask />} />
      <Route path="ask" element={<Ask />} />
      <Route path="records" element={<Records />} />
      <Route path="book" element={<Navigate to={BASE} replace />} />
      <Route path="appts" element={<Navigate to={BASE} replace />} />
    </Routes>
  );
}
