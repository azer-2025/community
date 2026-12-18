import { Navigate, Route, Routes } from 'react-router-dom';
import './recipes.css';
import './recipe-theme.css';
import Dish from './pages/Dish';
import Family from './pages/Family';
import Home from './pages/Home';
import Shared from './pages/Shared';
import Shopping from './pages/Shopping';

/**
 * 智能菜谱：首页按人、忌口和周期在本机排菜；全户 AI 周菜谱（D-131）独立保留；登记家人饮食情况；
 * 采购清单勾已买，「去周边好店买」跳到 /s/shops/，本服务不自己下单。按户共享。
 */
export default function RecipesRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="week" element={<Home initialPeriod="week" />} />
      <Route path="shared" element={<Shared />} />
      <Route path="family" element={<Family />} />
      <Route path="fridge" element={<Navigate to="/s/recipes/" replace />} />
      <Route path="shopping/:id" element={<Shopping />} />
      <Route path="plan/:id/dish" element={<Dish />} />
    </Routes>
  );
}
