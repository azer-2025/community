// 基础样式必须最先引入：壳子和各服务的样式随组件引入，排在它后面才能覆盖
import './styles/base.css';
import './components/apple.css';
import './components/liquid-glass-cards.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { BrowserRouter } from 'react-router-dom';
import App from './App';
import { installNativeNetwork } from './api/nativeNetwork';
import i18n from './i18n';
import { setupWechat } from './shell/wechat';

installNativeNetwork();
setupWechat();

// history 路由挂在 /r 下（docs/frontend.md 第 4 节），浏览器里的完整地址是 /r/s/<服务>/
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nextProvider i18n={i18n}>
      <BrowserRouter basename="/r">
        <App />
      </BrowserRouter>
    </I18nextProvider>
  </StrictMode>,
);
