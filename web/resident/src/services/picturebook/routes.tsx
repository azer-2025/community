import { Navigate, Route, Routes } from 'react-router-dom';
import { KidsClock } from '../../kids/KidsClock';
import { useSession } from '../../shell/session';
import BookPage from './pages/BookPage';
import Home from './pages/Home';
import ParentPage from './pages/Parent';
import Shelf, { ShelfBook } from './pages/Shelf';
import '../../kids/kids.css';
import './picturebook.css';

/**
 * 绘本伴读（D-135，docs/rules/kids_learning.md「绘本伴读」）。
 * 儿童模式下：选主题、主角、年龄 → AI 写故事、画插图 → 翻页阅读（浏览器朗读）→ 读后 3 个问题；我的书架。
 * 家长打开：孩子的书架和每本书、在这台手机上开启儿童模式。
 */
export default function PicturebookRoutes() {
  const { kids } = useSession();
  if (kids)
    return (
      <KidsClock>
        <Routes>
          <Route index element={<Home />} />
          <Route path="b/:id" element={<BookPage />} />
          <Route path="*" element={<Navigate to="/s/picturebook/" replace />} />
        </Routes>
      </KidsClock>
    );
  return (
    <Routes>
      <Route index element={<ParentPage />} />
      <Route path="child/:id" element={<Shelf />} />
      <Route path="child/:id/b/:bid" element={<ShelfBook />} />
      <Route path="*" element={<Navigate to="/s/picturebook/" replace />} />
    </Routes>
  );
}
