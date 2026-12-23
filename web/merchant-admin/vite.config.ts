import { defineConfig } from 'vite';

// 开发时 /api 转发到中台（backend，默认 8100）；构建产物挂在 /ma/（backend/app/main.py）。
export default defineConfig({
  base: '/ma/',
  server: { port: 5178, proxy: { '/api': 'http://127.0.0.1:8100' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
