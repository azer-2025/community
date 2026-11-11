import { Route, Routes } from 'react-router-dom';
import './album.css';
import AlbumHome from './pages/AlbumHome';
import FacePage from './pages/FacePage';
import PersonPage from './pages/PersonPage';
import PhotoView from './pages/PhotoView';
import ScenePage from './pages/ScenePage';
import Upload from './pages/Upload';

/** AI 相册（A，D-101）：时间线、上传、大图；人物识别同意页、人物、场景（A3-31～A3-35）。搜索、修复在 W4～W5 加。 */
export default function AlbumRoutes() {
  return (
    <Routes>
      <Route index element={<AlbumHome />} />
      <Route path="upload" element={<Upload />} />
      <Route path="photo/:id" element={<PhotoView />} />
      <Route path="face" element={<FacePage />} />
      <Route path="person/:id" element={<PersonPage />} />
      <Route path="scene/:tag" element={<ScenePage />} />
    </Routes>
  );
}
