import { defineConfig } from 'vite';

// 开发时 /api 转发到后端（8300）；构建产物由后端直接托管
export default defineConfig({
  server: { port: 5300, proxy: { '/api': 'http://127.0.0.1:8300' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
