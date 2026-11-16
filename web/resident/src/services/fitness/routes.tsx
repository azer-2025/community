import { Route, Routes } from 'react-router-dom';
import './fitness.css';
import Day from './pages/Day';
import Form from './pages/Form';
import FormResult from './pages/FormResult';
import Home from './pages/Home';
import Plan from './pages/Plan';
import Profile from './pages/Profile';
import Venues from './pages/Venues';

/** 健身教练（A，D-133）：首页、问卷、4 周计划、今日训练打卡、拍照纠正动作与结果、社区场馆。 */
export default function FitnessRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="profile" element={<Profile />} />
      <Route path="plan" element={<Plan />} />
      <Route path="day" element={<Day />} />
      <Route path="form" element={<Form />} />
      <Route path="form/:id" element={<FormResult />} />
      <Route path="venues" element={<Venues />} />
    </Routes>
  );
}
