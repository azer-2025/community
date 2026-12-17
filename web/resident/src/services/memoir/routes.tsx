import { Route, Routes } from 'react-router-dom';
import './memoir-controls.css';
import './memoir.css';
import Book from './pages/Book';
import Chapter from './pages/Chapter';
import Home from './pages/Home';
import Preview from './pages/Preview';
import Print from './pages/Print';

/** 家族回忆录（A，D-132）：我家的回忆录、一本书的章节、一章（口述、整理、配图）、成书预览、申请印制。 */
export default function MemoirRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="book/:id" element={<Book />} />
      <Route path="book/:id/preview" element={<Preview />} />
      <Route path="book/:id/print" element={<Print />} />
      <Route path="chapter/:id" element={<Chapter />} />
    </Routes>
  );
}
