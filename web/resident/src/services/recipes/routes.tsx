import { Route, Routes } from 'react-router-dom';
import './recipes.css';
import Dish from './pages/Dish';
import Family from './pages/Family';
import Fridge from './pages/Fridge';
import Home from './pages/Home';
import Shopping from './pages/Shopping';

/**
 * 营养菜谱（D-131）：首页看这周菜谱（按天切换）→ 单道菜做法；登记家人饮食情况、冰箱食材（可拍照识别）；
 * 采购清单勾已买，「去周边好店买」跳到 /s/shops/，本服务不自己下单。按户共享。
 */
export default function RecipesRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="family" element={<Family />} />
      <Route path="fridge" element={<Fridge />} />
      <Route path="shopping/:id" element={<Shopping />} />
      <Route path="plan/:id/dish" element={<Dish />} />
    </Routes>
  );
}
