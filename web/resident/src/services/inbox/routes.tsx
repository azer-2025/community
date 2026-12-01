import { Navigate, Route, Routes } from 'react-router-dom';
import Inbox from './Inbox';
import './inbox.css';

/** 消息（D-119）：/demo/inbox/ 站内信列表。 */
export default function InboxRoutes() {
  return (
    <Routes>
      <Route index element={<Inbox />} />
      <Route path="*" element={<Navigate to="/demo/inbox/" replace />} />
    </Routes>
  );
}
