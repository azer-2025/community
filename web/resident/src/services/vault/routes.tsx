import { Route, Routes } from 'react-router-dom';
import './vault.css';
import BoxPage from './pages/Box';
import CapsulePage, { ReceiptsPage } from './pages/Capsule';
import EmergencyPage from './pages/Emergency';
import ExportPage from './pages/Export';
import VaultHome from './pages/Home';
import LedgerPage from './pages/Ledger';
import RightsPage from './pages/Rights';

/** 家庭私档路由，现场急救页由当班人员实名调阅。 */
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
