import { Route, Routes } from 'react-router-dom';
import './elder.css';
import './care.css';
import AlertDetail from './pages/AlertDetail';
import Away from './pages/Away';
import CareHome, { CareAccessPage, CareVisitPage } from './pages/Care';
import ElderDetail from './pages/ElderDetail';
import FamilyHome from './pages/FamilyHome';
import Home from './pages/Home';

/** 银发守护（A，D-138）：首页（老人本人大按钮 / 家属的守护列表）、老人详情、告警时间线、外出暂停。 */
export default function ElderRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="family" element={<FamilyHome />} />
      <Route path="care" element={<CareHome />} />
      <Route path="care/access" element={<CareAccessPage />} />
      <Route path="care/visit/:id" element={<CareVisitPage />} />
      <Route path="elder/:id" element={<ElderDetail />} />
      <Route path="elder/:id/away" element={<Away />} />
      <Route path="alert/:id" element={<AlertDetail />} />
    </Routes>
  );
}
