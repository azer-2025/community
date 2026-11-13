import { Route, Routes } from 'react-router-dom';
import './assistant.css';
import Calendar from './pages/Calendar';
import Detail from './pages/Detail';
import Draft from './pages/Draft';
import DraftView from './pages/DraftView';
import Edit from './pages/Edit';
import Home from './pages/Home';
import Todos from './pages/Todos';

/**
 * 私人助理（D-136）：首页（一句话添加、今日安排和待办）、确认 / 添加 / 修改、事项详情、日历（周 / 月）、全部待办、
 * 起草消息和结果。到点提醒的站内信链到 /s/assistant/i/<编号>。
 */
export default function AssistantRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<Edit />} />
      <Route path="i/:id" element={<Detail />} />
      <Route path="i/:id/edit" element={<Edit />} />
      <Route path="cal" element={<Calendar />} />
      <Route path="todos" element={<Todos />} />
      <Route path="draft" element={<Draft />} />
      <Route path="d/:id" element={<DraftView />} />
    </Routes>
  );
}
