import { Route, Routes } from 'react-router-dom';
import './mind.css';
import Chat from './pages/Chat';
import Home from './pages/Home';
import Refer from './pages/Refer';
import Result from './pages/Result';
import Test from './pages/Test';

/** 心理陪伴（D-134）：首页、倾诉、测评（答题、结果）、转专业咨询师。 */
export default function MindRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="chat" element={<Chat />} />
      <Route path="test/:scale" element={<Test />} />
      <Route path="result/:id" element={<Result />} />
      <Route path="refer" element={<Refer />} />
    </Routes>
  );
}
