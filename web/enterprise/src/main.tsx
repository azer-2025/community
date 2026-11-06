// 基础样式必须最先引入：外壳和各服务的样式随它们引入，排在后面才能覆盖
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename="/e">
      <App />
    </BrowserRouter>
  </StrictMode>,
);
