import { Route, Routes } from 'react-router-dom';
import './health-archive.css';
import Form from './pages/Form';
import Home from './pages/Home';

export default function HealthArchiveRoutes() {
  return (
    <Routes>
      <Route index element={<Home />} />
      <Route path="edit" element={<Form />} />
    </Routes>
  );
}
