import { Route, Routes } from 'react-router-dom';
import './family-plan.css';
import Detail from './pages/Detail';
import Form from './pages/Form';
import Home from './pages/Home';

export default function FamilyPlanRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<Form />} />
      <Route path=":id" element={<Detail />} />
      <Route path=":id/edit" element={<Form />} />
    </Routes>
  );
}
