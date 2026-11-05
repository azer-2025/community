import { Route, Routes } from 'react-router-dom';
import './album.css';
import AlbumHome from './pages/AlbumHome';
import PhotoView from './pages/PhotoView';
import Upload from './pages/Upload';

/** AI 相册（A，D-101）：时间线、上传、大图。人物、场景、搜索、修复在 W3～W5 加。 */
export default function AlbumRoutes() {
  return (
    <Routes>
      <Route index element={<AlbumHome />} />
      <Route path="upload" element={<Upload />} />
      <Route path="photo/:id" element={<PhotoView />} />
    </Routes>
  );
}
