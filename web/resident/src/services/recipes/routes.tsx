import { Route, Routes } from 'react-router-dom';
import Shared from './pages/Shared';
import './recipes.css';
import './recipe-theme.css';
import CustomRecipeDetail from './pages/CustomRecipeDetail';
import Dish from './pages/Dish';
import Family from './pages/Family';
import Fridge from './pages/Fridge';
import Home from './pages/Home';
import MyRecipes from './pages/MyRecipes';
import RecipeForm from './pages/RecipeForm';
import Shopping from './pages/Shopping';

/**
 * 营养菜谱（D-131）：首页看这周菜谱（按天切换）→ 单道菜做法；登记家人饮食情况、冰箱食材（可拍照识别）；
 * 采购清单勾已买，「去周边好店买」跳到 /s/shops/，本服务不自己下单。按户共享。
 */
export default function RecipesRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="week" element={<Home initialPeriod="week" />} />
      <Route path="shared" element={<Shared />} />
      <Route path="mine" element={<MyRecipes />} />
      <Route path="mine/new" element={<RecipeForm />} />
      <Route path="mine/:id" element={<CustomRecipeDetail />} />
      <Route path="mine/:id/edit" element={<RecipeForm />} />
      <Route path="family" element={<Family />} />
      <Route path="fridge" element={<Fridge />} />
      <Route path="shopping/:id" element={<Shopping />} />
      <Route path="plan/:id/dish" element={<Dish />} />
    </Routes>
  );
}
