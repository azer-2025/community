import { defineConfig } from 'vite';

// 企业端挂在 /e/ 下（D-106）。开发时 /api 转发到中台（backend，默认 8100）
export default defineConfig({
  base: '/e/',
  server: { port: 5177, proxy: { '/api': 'http://127.0.0.1:8100' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
