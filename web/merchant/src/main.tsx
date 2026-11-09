// 基础样式必须最先引入：外壳和各页面的样式随组件引入，排在它后面才能按先后覆盖
import './styles/base.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter basename="/m">
      <App />
    </BrowserRouter>
  </StrictMode>,
);
