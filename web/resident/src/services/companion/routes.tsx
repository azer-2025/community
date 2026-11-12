import { Route, Routes } from 'react-router-dom';
import './companion.css';
import Chat from './pages/Chat';
import Family from './pages/Family';
import Home from './pages/Home';
import Messages from './pages/Messages';
import Operas from './pages/Operas';
import Paper from './pages/Paper';

/** 老人陪伴（D-134）：首页、陪伴聊天、读报、听戏、子女留言（老人这边）、家属看看（情绪周报 + 给老人留言）。 */
export default function CompanionRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="chat" element={<Chat />} />
      <Route path="paper" element={<Paper />} />
      <Route path="operas" element={<Operas />} />
      <Route path="messages" element={<Messages />} />
      <Route path="family" element={<Family />} />
    </Routes>
  );
}
