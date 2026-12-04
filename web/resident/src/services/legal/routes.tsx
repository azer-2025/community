import { Navigate, Route, Routes } from 'react-router-dom';
import './legal.css';
import { BASE } from './api';
import Ask from './pages/Ask';
import DocNew from './pages/DocNew';
import Docs from './pages/Docs';
import DocView from './pages/DocView';
import Home from './pages/Home';

/** 法律咨询（D-134）：场景问答和文书起草。 */
export default function LegalRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="ask" element={<Ask />} />
      <Route path="docs" element={<Docs />} />
      <Route path="docs/new/:template" element={<DocNew />} />
      <Route path="docs/:id" element={<DocView />} />
      <Route path="lawyer" element={<Navigate to={BASE} replace />} />
    </Routes>
  );
}
