import { Route, Routes } from 'react-router-dom';
import './swap.css';
import Home from './pages/Home';
import Item from './pages/Item';
import Mine from './pages/Mine';
import Publish from './pages/Publish';

/** 邻里闲置（A，D-132）：社区闲置列表、拍照识别发布、详情（我想要 / 选人 / 已出）、我发布的和我想要的。 */
export default function SwapRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<Publish />} />
      <Route path="item/:id" element={<Item />} />
      <Route path="mine" element={<Mine />} />
    </Routes>
  );
}
