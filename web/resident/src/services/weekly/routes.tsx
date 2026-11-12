import { Navigate, Route, Routes } from 'react-router-dom';
import Child from './pages/Child';
import Home from './pages/Home';
import ReportPage from './pages/Report';
import '../../kids/kids.css';
import './weekly.css';

/**
 * 学情周报（D-135，docs/rules/kids_learning.md「学情周报」）：给家长看。选孩子 → 生成一周周报 → 汇总、AI 点评和建议、
 * 推荐社区托管与兴趣班；历史周报。
 */
export default function WeeklyRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="child/:id" element={<Child />} />
      <Route path="child/:id/r/:rid" element={<ReportPage />} />
      <Route path="*" element={<Navigate to="/s/weekly/" replace />} />
    </Routes>
  );
}
