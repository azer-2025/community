import { Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import './report.css';
import './report-apple.css';
import Detail from './pages/Detail';
import Home from './pages/Home';
import Shoot from './pages/Shoot';

/** 报告解读（A，D-133）：历史报告、拍报告识别解读、报告详情。 */
export default function ReportRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<Shoot />} />
      <Route path="r/:id" element={<Detail />} />
    </Routes>
  );
}
