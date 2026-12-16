import { Navigate, Route, Routes } from 'react-router-dom';
import './ledger.css';
import './receipt-controls.css';
import './receipt-scan.css';
import Detail from './pages/Detail';
import EntryForm from './pages/EntryForm';
import Home from './pages/Home';
import ReceiptReview from './pages/ReceiptReview';
import Scan from './pages/Scan';

/**
 * 家庭账本（D-131）：本月收支 → 记一笔 / 拍小票 → 一笔的详情、改、删；
 * 大模型按本月账目给 3 条节省建议。账本按户共享。
 */
export default function LedgerRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="add" element={<EntryForm />} />
      <Route path="scan" element={<Scan />} />
      <Route path="scan/review/:receiptId" element={<ReceiptReview />} />
      <Route path="import" element={<Navigate to="/s/ledger/" replace />} />
      <Route path="entry/:id" element={<Detail />} />
      <Route path="entry/:id/edit" element={<EntryForm />} />
    </Routes>
  );
}
