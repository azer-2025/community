import { Route, Routes } from 'react-router-dom';
import './pets.css';
import Ask from './pages/Ask';
import Home from './pages/Home';
import PetDetail from './pages/PetDetail';
import PetForm from './pages/PetForm';
import Places from './pages/Places';

/**
 * 宠物管家（D-131）：首页看快到期的疫苗驱虫和宠物 → 宠物档案（记疫苗驱虫，下次时间按规则排）；
 * 健康问答（AI，严重症状提示尽快就医）；附近宠物店和宠物医院（附近商圈「宠物」分类）。按户共享。
 */
export default function PetsRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<PetForm />} />
      <Route path="pet/:id" element={<PetDetail />} />
      <Route path="pet/:id/edit" element={<PetForm />} />
      <Route path="ask" element={<Ask />} />
      <Route path="places" element={<Places />} />
    </Routes>
  );
}
