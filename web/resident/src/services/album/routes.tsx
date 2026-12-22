import { useState } from 'react';
import { Route, Routes, useLocation } from 'react-router-dom';
import './album.css';
import AlbumHome from './pages/AlbumHome';
import { AlbumCollectionPage, AlbumCollections, AlbumInvitation } from './pages/Collections';
import ExportPage from './pages/ExportPage';
import FacePage from './pages/FacePage';
import FixPage from './pages/FixPage';
import PersonPage from './pages/PersonPage';
import PhotoView from './pages/PhotoView';
import ScenePage from './pages/ScenePage';
import SearchPage from './pages/SearchPage';
import Trash from './pages/Trash';
import Upload from './pages/Upload';
import VideoNew from './pages/VideoNew';
import VideoPage from './pages/VideoPage';
import Videos from './pages/Videos';
import VoiceHistory from './pages/VoiceHistory';
import './pages/potluck.css';

/** AI 相册（A，D-101）：时间线、上传、大图；人物识别同意页、人物、场景（A3-31～A3-35）；
 *  修复与上色、搜索、回忆视频、回收站、打包下载（A4-31～A4-34、A5-31～A5-35，D-120）。 */
export default function AlbumRoutes() {
  const { pathname } = useLocation();
  const [introDone, setIntroDone] = useState(false);
  return (
    <Routes>
      <Route index element={<AlbumHome showIntro={!introDone} onIntroDone={() => setIntroDone(true)} />} />
      <Route path="voice-history" element={<VoiceHistory />} />
      <Route path="collections" element={<AlbumCollections />} />
      <Route path="collections/join" element={<AlbumInvitation />} />
      <Route path="collections/:id" element={<AlbumCollectionPage key={pathname} />} />
      <Route path="upload" element={<Upload />} />
      <Route path="photo/:id" element={<PhotoView />} />
      <Route path="face" element={<FacePage />} />
      <Route path="person/:id" element={<PersonPage />} />
      <Route path="scene/:tag" element={<ScenePage />} />
      <Route path="search" element={<SearchPage />} />
      <Route path="fix/:id" element={<FixPage />} />
      <Route path="videos" element={<Videos />} />
      <Route path="videos/new" element={<VideoNew />} />
      <Route path="videos/:id" element={<VideoPage />} />
      <Route path="trash" element={<Trash />} />
      <Route path="export" element={<ExportPage />} />
    </Routes>
  );
}
