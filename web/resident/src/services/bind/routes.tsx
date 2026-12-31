import { Navigate, Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import './bind.css';
import Bind from './pages/Bind';
import Family from './pages/Family';
import Login from './pages/Login';
import Result from './pages/Result';

/** 绑定房屋（A，D-128）：/demo/account/ 填写（?mode=add 再添一套房），/demo/account/result 绑定结果。 */
export default function BindRoutes() {
  return (
    <Routes>
      <Route index element={<Bind />} />
      <Route path="login" element={<Login />} />
      <Route path="family" element={<Family />} />
      <Route path="result" element={<Result />} />
      <Route path="*" element={<Navigate to="/demo/account/" replace />} />
    </Routes>
  );
}
