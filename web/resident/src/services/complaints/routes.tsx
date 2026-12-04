import { Route, Routes } from 'react-router-dom';
import './complaints.css';
import Detail from './pages/Detail';
import Form from './pages/Form';
import Home from './pages/Home';

export default function ComplaintRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="new" element={<Form />} />
      <Route path=":id" element={<Detail />} />
    </Routes>
  );
}
