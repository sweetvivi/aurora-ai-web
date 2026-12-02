/**
 * TwitCanva 原项目通过 https://cdn.tailwindcss.com 在运行时生成样式。
 * 内网/离线环境下 CDN 不可用，这里改为本地 Tailwind CLI 构建，
 * 扫描 index.html 与 src 下的 TS/TSX，产出与 CDN 默认配置等价的工具类。
 * @type {import('tailwindcss').Config}
 */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {},
  },
  plugins: [],
}
