import { Navigate, Route, Routes } from 'react-router-dom';
import BillDetail from './pages/BillDetail';
import Home from './pages/Home';
import Receipt from './pages/Receipt';
import Records from './pages/Records';
import './bills.css';

/**
 * 物业缴费（A3-51～A3-53，D-107、D-137）：/s/bills/ 本户账单（待缴勾选合并缴、已缴），bill/:id 一笔账单怎么算的，
 * records 缴费记录，receipts/:id 电子收据（付好了跳这里；管家服务卡、站内信也链到这里）。
 */
export default function BillsRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="bill/:id" element={<BillDetail />} />
      <Route path="records" element={<Records />} />
      <Route path="receipts/:id" element={<Receipt />} />
      <Route path="*" element={<Navigate to="/s/bills/" replace />} />
    </Routes>
  );
}
