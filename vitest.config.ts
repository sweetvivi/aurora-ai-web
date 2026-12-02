import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vitest/config'

/**
 * 前端单测配置。
 *
 * 刻意不继承 `vite.config.ts`：那边挂着 vue / unocss / auto-import 等插件，
 * 对纯逻辑测试是额外负担。这里只保留 `@` 别名，测试目标是数据与组合式函数，
 * 不渲染组件。
 */
export default defineConfig({
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.spec.ts', 'tests/**/*.spec.ts'],
  },
})
