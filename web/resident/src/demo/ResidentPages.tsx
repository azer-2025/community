import { Route, Routes } from 'react-router-dom';
import BindRoutes from '../services/bind/routes';
import ElderRoutes from '../services/elder/routes';
import InboxRoutes from '../services/inbox/routes';
import './resident.css';

/** 居民身份、家庭守护和消息共用首页的导航栈与登录会话。 */
export default function ResidentPages() {
  return (
    <div className="dm-resident">
      <Routes>
        <Route path="account/*" element={<BindRoutes />} />
        <Route path="elder/*" element={<ElderRoutes />} />
        <Route path="inbox/*" element={<InboxRoutes />} />
      </Routes>
    </div>
  );
}
