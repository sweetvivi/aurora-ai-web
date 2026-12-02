import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';
import { installAuthedMediaObserver } from './services/apiClient';

// 画布素材与生成结果都放在需要 Bearer 鉴权的后端地址上，
// 这里统一把 <img>/<video> 的受保护 src 换成 blob URL。
installAuthedMediaObserver();

const rootElement = document.getElementById('root');
if (!rootElement) {
  throw new Error("Could not find root element to mount to");
}

const root = ReactDOM.createRoot(rootElement);
root.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
