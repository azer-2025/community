import { Route, Routes } from 'react-router-dom';
import './learning-plan.css';
import Detail from './pages/Detail';
import Edit from './pages/Edit';
import Home from './pages/Home';
import NewPlan from './pages/NewPlan';

export default function LearningPlanRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<NewPlan />} />
      <Route path=":id" element={<Detail />} />
      <Route path=":id/edit" element={<Edit />} />
    </Routes>
  );
}
