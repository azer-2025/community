import { Route, Routes } from 'react-router-dom';
import '../bills/bills.css';
import './legal.css';
import './legal-apple.css';
import Ask from './pages/Ask';
import DocNew from './pages/DocNew';
import Docs from './pages/Docs';
import DocView from './pages/DocView';
import Lawyer from './pages/Lawyer';

/** 法律咨询（D-134）：入口即私人卷宗工作台（Ask），兼容 /ask；文书起草与约社区律师。 */
export default function LegalRoutes() {
  return (
    <Routes>
      <Route index element={<Ask />} />
      <Route path="ask" element={<Ask />} />
      <Route path="docs" element={<Docs />} />
      <Route path="docs/new/:template" element={<DocNew />} />
      <Route path="docs/:id" element={<DocView />} />
      <Route path="lawyer" element={<Lawyer />} />
    </Routes>
  );
}
