import path from 'path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * TwitCanva 作为「Aurora AI」前台的 AI 画布子站。
 *
 * 关键点：
 * - `base: '/twitcanva/'`：子站挂在 `/twitcanva/` 前缀下，由前台 dev/prod 服务托管；
 * - `build.outDir: '../public/twitcanva'`：直接产出到前台 `public/` 目录，
 *   供 `src/views/ai-canvas/TwitCanvaView.vue` 以 iframe 加载；
 * - 不再需要自带的服务端代理：所有接口统一走相对路径 `/api/v1/ai-canvas/**`，
 *   命中前台 Vite 代理（dev）或同源后端（prod）。
 */
export default defineConfig({
  base: '/twitcanva/',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  build: {
    outDir: '../public/twitcanva',
    emptyOutDir: true,
    chunkSizeWarningLimit: 4096,
  },
});
