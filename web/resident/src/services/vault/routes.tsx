import { Route, Routes } from 'react-router-dom';
import './vault.css';
import BoxPage from './pages/Box';
import CapsulePage, { ReceiptsPage } from './pages/Capsule';
import EmergencyPage from './pages/Emergency';
import ExportPage from './pages/Export';
import VaultHome from './pages/Home';
import LedgerPage from './pages/Ledger';
import RightsPage from './pages/Rights';

/** 家庭私档路由：总览、最小急救胶囊、机密证件箱、全链路隐私透明账本、权利受理、离线归档与物理粉碎、免登录限时现场急救页。 */
export default function VaultRoutes() {
  return (
    <Routes>
      <Route index element={<VaultHome />} />
      <Route path="capsule" element={<CapsulePage />} />
      <Route path="receipts" element={<ReceiptsPage />} />
      <Route path="box" element={<BoxPage />} />
      <Route path="ledger" element={<LedgerPage />} />
      <Route path="rights" element={<RightsPage />} />
      <Route path="export" element={<ExportPage />} />
      <Route path="emergency/:token" element={<EmergencyPage />} />
    </Routes>
  );
}
