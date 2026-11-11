import { Route, Routes } from 'react-router-dom';
import './medication.css';
import Confirm from './pages/Confirm';
import Detail from './pages/Detail';
import Family from './pages/Family';
import Home from './pages/Home';
import Scan from './pages/Scan';

/** 用药提醒（A，D-108）：今天的药、拍药盒加药、核对确认（配伍提醒）、药品详情与改提醒、谁能看。到点提醒在 A4-36。 */
export default function MedicationRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="scan" element={<Scan />} />
      <Route path="add" element={<Confirm />} />
      <Route path="med/:id" element={<Detail />} />
      <Route path="family" element={<Family />} />
    </Routes>
  );
}
