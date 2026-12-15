import { defineConfig } from 'vite';

// 居民端挂在同一域名的 /r/ 下（docs/frontend.md 第 4 节）；开发时 /api 转发到中台（backend，默认 8100）
export default defineConfig({
  base: '/r/',
  server: { port: 5174, proxy: { '/api': 'http://127.0.0.1:8100', '^/openapi\\.json$': 'http://127.0.0.1:8100' } },
  build: { outDir: 'dist', emptyOutDir: true },
});
