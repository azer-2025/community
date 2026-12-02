import { Route, Routes } from 'react-router-dom';
import './vault.css';
import CapsulePage, { ReceiptsPage } from './pages/Capsule';
import EmergencyPage from './pages/Emergency';
import VaultHome from './pages/Home';

/** 家庭私档路由：私档总览、急救与入户胶囊、调阅回执、免登录限时现场急救页。 */
export default function VaultRoutes() {
  return (
    <Routes>
      <Route index element={<VaultHome />} />
      <Route path="capsule" element={<CapsulePage />} />
      <Route path="receipts" element={<ReceiptsPage />} />
      <Route path="emergency/:token" element={<EmergencyPage />} />
    </Routes>
  );
}
