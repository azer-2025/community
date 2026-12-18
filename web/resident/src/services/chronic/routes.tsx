import { Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import './chronic.css';
import './chronic-apple.css';
import Add from './pages/Add';
import Devices from './pages/Devices';
import FollowupDetail from './pages/FollowupDetail';
import Followups from './pages/Followups';
import Home from './pages/Home';
import Scan from './pages/Scan';
import Trend from './pages/Trend';

/** 慢病管理（A，D-133）：今日概览、记一笔、拍血压计、趋势、随访记录、设备。 */
export default function ChronicRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="add" element={<Add />} />
      <Route path="scan" element={<Scan />} />
      <Route path="trend" element={<Trend />} />
      <Route path="followups" element={<Followups />} />
      <Route path="followups/:id" element={<FollowupDetail />} />
      <Route path="devices" element={<Devices />} />
    </Routes>
  );
}
