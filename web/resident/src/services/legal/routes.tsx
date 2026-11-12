import { Route, Routes } from 'react-router-dom';
import './legal.css';
import Ask from './pages/Ask';
import DocNew from './pages/DocNew';
import Docs from './pages/Docs';
import DocView from './pages/DocView';
import Home from './pages/Home';
import Lawyer from './pages/Lawyer';

/** 法律咨询（D-134）：首页（选场景、最近咨询）、问答、文书（模板、填写、全文）、约社区律师。 */
export default function LegalRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="ask" element={<Ask />} />
      <Route path="docs" element={<Docs />} />
      <Route path="docs/new/:template" element={<DocNew />} />
      <Route path="docs/:id" element={<DocView />} />
      <Route path="lawyer" element={<Lawyer />} />
    </Routes>
  );
}
