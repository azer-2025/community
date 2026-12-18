import { Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import './policy.css';
import './policy-apple.css';
import Applications from './pages/Applications';
import Consent from './pages/Consent';
import Detail from './pages/Detail';
import FormPage from './pages/Form';
import Home from './pages/Home';

/**
 * 惠民政策助手（D-231）：为我推荐 / 全部政策、政策详情（条件逐条比对、材料清单、记录申请）、协助填表、授权管理、我的申请。
 * 新政策推送、申请提醒的站内信都链到 /s/policy/p/<编号>。
 */
export default function PolicyRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="hall" element={<Home title="政务大厅" />} />
      <Route path="consent" element={<Consent />} />
      <Route path="apply" element={<Applications />} />
      <Route path="p/:code" element={<Detail />} />
      <Route path="p/:code/form" element={<FormPage />} />
    </Routes>
  );
}
