import { Route, Routes } from 'react-router-dom';
import './ledger.css';
import Detail from './pages/Detail';
import EntryForm from './pages/EntryForm';
import Home from './pages/Home';
import Import from './pages/Import';
import Scan from './pages/Scan';

/**
 * 家庭账本（D-131）：本月收支和分类占比 → 记一笔 / 拍小票 / 导入微信支付宝账单 → 一笔的详情、改、删；
 * 大模型按本月账目给 3 条节省建议。账本按户共享。
 */
export default function LedgerRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="add" element={<EntryForm />} />
      <Route path="scan" element={<Scan />} />
      <Route path="import" element={<Import />} />
      <Route path="entry/:id" element={<Detail />} />
      <Route path="entry/:id/edit" element={<EntryForm />} />
    </Routes>
  );
}
