import { Route, Routes } from 'react-router-dom';
import './idphoto-controls.css';
import './idphoto.css';
import Home from './pages/Home';
import Make from './pages/Make';
import Work from './pages/Work';

/** 证件照（A，D-132）：规格表和我的作品、拍自拍生成、作品（单张、冲印版、下载）。 */
export default function IdPhotoRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<Make />} />
      <Route path="work/:id" element={<Work />} />
    </Routes>
  );
}
