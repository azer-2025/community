import { defineConfig } from 'vite';

// 商户端（docs/merchant.md 第 1 节）：中台在 /m/ 下托管；开发时 5176 端口，/api 转发到中台（backend，默认 8100）
export default defineConfig({
  base: '/m/',
  server: { port: 5176, proxy: { '/api': 'http://127.0.0.1:8100' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
