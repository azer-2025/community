import { defineConfig } from 'vite';

// 管理后台挂在 /admin/ 下；开发时 /api 转发到中台（backend，默认 8100）
export default defineConfig({
  base: '/admin/',
  server: { port: 5173, proxy: { '/api': 'http://127.0.0.1:8100' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
