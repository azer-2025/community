import { Navigate, Route, Routes } from 'react-router-dom';
import './recipes.css';
import './recipe-controls.css';
import './recipe-theme.css';
import CustomRecipeDetail from './pages/CustomRecipeDetail';
import Dish from './pages/Dish';
import Family from './pages/Family';
import Home from './pages/Home';
import MyRecipes from './pages/MyRecipes';
import RecipeForm from './pages/RecipeForm';
import Shared from './pages/Shared';
import Shopping from './pages/Shopping';

// 默认打开按参与人排菜的日/周菜单；原有按户记录和个人自建菜谱仍保留。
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
      <Route path="fridge" element={<Navigate to="/s/recipes/" replace />} />
      <Route path="shopping/:id" element={<Shopping />} />
      <Route path="plan/:id/dish" element={<Dish />} />
    </Routes>
  );
}
