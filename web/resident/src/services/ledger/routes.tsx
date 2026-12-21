import { Route, Routes } from 'react-router-dom';
import './ledger.css';
import Detail from './pages/Detail';
import EntryForm from './pages/EntryForm';
import Home from './pages/Home';
import Import from './pages/Import';
import Scan from './pages/Scan';
import SplitBill from './pages/SplitBill';

/**
 * 生活记账 / 家庭账本（D-131）：
 * 首页概览（成员共享、月度支出、明细/分类/分账）→ 记一笔 / 拍小票 / 导入账单 → 账单详情（收款单风格）→ AA 分账。
 */
export default function LedgerRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="add" element={<EntryForm />} />
      <Route path="scan" element={<Scan />} />
      <Route path="import" element={<Import />} />
      <Route path="split" element={<SplitBill />} />
      <Route path="split/:id" element={<SplitBill />} />
      <Route path="entry/:id" element={<Detail />} />
      <Route path="entry/:id/edit" element={<EntryForm />} />
    </Routes>
  );
}
