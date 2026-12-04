import { Route, Routes } from 'react-router-dom';
import Chat from './pages/Chat';
import './ai.css';

export default function AiRoutes() {
  return (
    <Routes>
      <Route index element={<Chat />} />
    </Routes>
  );
}
