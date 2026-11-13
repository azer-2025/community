import { Route, Routes } from 'react-router-dom';
import './rehab.css';
import Home from './pages/Home';
import Program from './pages/Program';
import Share from './pages/Share';
import Train from './pages/Train';

/** 康复训练（A，D-133）：方案库与进度、方案详情、跟着练、给康复师看。 */
export default function RehabRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="program/:key" element={<Program />} />
      <Route path="train" element={<Train />} />
      <Route path="share" element={<Share />} />
    </Routes>
  );
}
