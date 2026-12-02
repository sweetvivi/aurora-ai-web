import { fileURLToPath, URL } from 'node:url'
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import UnoCSS from 'unocss/vite'

const PUBLIC_ROUTES = [
  { path: '/', changefreq: 'daily', priority: '1.0' },
  { path: '/painting', changefreq: 'weekly', priority: '0.9' },
  { path: '/image-generation', changefreq: 'weekly', priority: '0.9' },
  { path: '/smart-editing', changefreq: 'weekly', priority: '0.9' },
  { path: '/smart-editing/remove-bg', changefreq: 'weekly', priority: '0.8' },
  { path: '/smart-editing/remove-object', changefreq: 'weekly', priority: '0.8' },
  { path: '/3d', changefreq: 'weekly', priority: '0.8' },
  { path: '/super-agent', changefreq: 'weekly', priority: '0.8' },
  { path: '/free-tools', changefreq: 'weekly', priority: '0.7' },
] as const

function normalizeSiteOrigin(value: string) {
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return ''
    return url.origin
  } catch {
    return ''
  }
}

function createSeoFilesPlugin(siteOrigin: string): Plugin {
  let outDir = ''

  return {
    name: 'aurora-ai-web-seo-files',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    transformIndexHtml(html: string) {
      if (!siteOrigin) return []

      // 社交平台抓取器大多不执行 JS，静态 meta 必须是绝对地址。
      // 配置 VITE_PUBLIC_SITE_URL 后，构建时把分享图的相对路径补全为绝对 URL。
      const shareImageUrl = `${siteOrigin}/brand/og-image-1200x630.png`
      return {
        html: html.split('/brand/og-image-1200x630.png').join(shareImageUrl),
        tags: [
          {
            tag: 'link',
            attrs: {
              rel: 'canonical',
              href: `${siteOrigin}/`,
            },
            injectTo: 'head' as const,
          },
          {
            tag: 'meta',
            attrs: {
              property: 'og:url',
              content: `${siteOrigin}/`,
            },
            injectTo: 'head' as const,
          },
        ],
      }
    },
    closeBundle() {
      if (!siteOrigin || !outDir) return

      const lastmod = new Date().toISOString().slice(0, 10)
      const robots = [
        'User-agent: *',
        'Allow: /',
        'Disallow: /admin',
        'Disallow: /login',
        'Disallow: /canvas',
        'Disallow: /user-center',
        'Disallow: /free-tools/',
        'Disallow: /twitcanva/',
        '',
        `Sitemap: ${siteOrigin}/sitemap.xml`,
        '',
      ].join('\n')
      const urls = PUBLIC_ROUTES.map(
        (route) => `  <url>
    <loc>${siteOrigin}${route.path}</loc>
    <lastmod>${lastmod}</lastmod>
    <changefreq>${route.changefreq}</changefreq>
    <priority>${route.priority}</priority>
  </url>`,
      ).join('\n')
      const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>
`

      writeFileSync(resolve(outDir, 'robots.txt'), robots)
      writeFileSync(resolve(outDir, 'sitemap.xml'), sitemap)
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const isProductionBuild = command === 'build'

  if (isProductionBuild) {
    const backend = String(env.VITE_BACKEND || '').trim().toLowerCase()
    if (backend !== 'java') {
      throw new Error('Production build requires VITE_BACKEND to be explicitly set to java.')
    }
    if (env.VITE_REQUIRE_LOGIN !== 'true') {
      throw new Error('Production build requires VITE_REQUIRE_LOGIN=true.')
    }
    if (env.VITE_AUTO_LOGIN_USERNAME || env.VITE_AUTO_LOGIN_PASSWORD) {
      throw new Error('Production build must not contain auto-login credentials.')
    }
    if (env.VITE_ADMIN_API_KEY) {
      throw new Error('Production build must not embed the admin API key.')
    }
  }

  const proxyTarget = env.VITE_PROXY_TARGET || 'http://localhost:8080'
  const siteOrigin = normalizeSiteOrigin(env.VITE_PUBLIC_SITE_URL || '')
  const isDevServer = command === 'serve'

  return defineConfig({
    plugins: [
      vue(),
      UnoCSS(),
      vueDevTools(),
      createSeoFilesPlugin(siteOrigin),
      AutoImport({
        resolvers: [ElementPlusResolver()],
        dts: isDevServer ? 'auto-imports.d.ts' : false,
      }),
      Components({
        resolvers: [ElementPlusResolver()],
        dts: isDevServer ? 'components.d.ts' : false,
      }),
    ],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    /*
     * Element Plus 走按需 resolver，首次访问新组件会触发 optimizeDeps
     * 重新预构建，导致已打开页面 504 Outdated Optimize Dep / 模块加载失败。
     * 这里把后台管理页用到的组件样式预先声明，避免会话中途的失效重载。
     *
     * ⚠️ 本机还有一个放大后果：WorkBuddy 的 node-safe-delete 守卫会拦截 Vite
     * 提交阶段对旧 deps 目录的批量删除（count > threshold 直接抛错，Node 进程退出，
     * 见 node-safe-delete-shim.cjs）。会话中途的重新预构建几乎必然踩到它，
     * 所以**新增 Element Plus 组件时必须同时补进这个列表**。
     */
    optimizeDeps: {
      include: [
        // 调整视角面板的三维取景器：预构建，避免会话中途新增依赖触发重载
        'three',
        'three/examples/jsm/controls/OrbitControls.js',
        'element-plus/es',
        'element-plus/es/components/base/style/css',
        'element-plus/es/components/alert/style/css',
        'element-plus/es/components/button/style/css',
        'element-plus/es/components/card/style/css',
        'element-plus/es/components/checkbox/style/css',
        'element-plus/es/components/color-picker/style/css',
        'element-plus/es/components/dialog/style/css',
        'element-plus/es/components/drawer/style/css',
        'element-plus/es/components/empty/style/css',
        'element-plus/es/components/form/style/css',
        'element-plus/es/components/form-item/style/css',
        'element-plus/es/components/icon/style/css',
        'element-plus/es/components/input/style/css',
        'element-plus/es/components/input-number/style/css',
        'element-plus/es/components/loading/style/css',
        'element-plus/es/components/message/style/css',
        'element-plus/es/components/message-box/style/css',
        'element-plus/es/components/option/style/css',
        'element-plus/es/components/pagination/style/css',
        'element-plus/es/components/radio/style/css',
        'element-plus/es/components/radio-button/style/css',
        'element-plus/es/components/select/style/css',
        'element-plus/es/components/switch/style/css',
        'element-plus/es/components/table/style/css',
        'element-plus/es/components/table-column/style/css',
        'element-plus/es/components/tag/style/css',
      ],
    },
    server: {
      // 与 houtai 控制台（5173）错开
      port: 5174,
      // 同 WiFi 协作：代理到本机局域网 IP，其他人改前端也能打到同一后端
      host: true,
      // pnpm dev 启动后自动打开浏览器
      open: true,
      proxy: {
        '/api': {
          // target 由 VITE_PROXY_TARGET 配置；默认 java → http://localhost:8080
          target: proxyTarget,
          changeOrigin: true,
        },
        // 历史消息里可能是相对路径 /uploads/...；必须代理，否则只有本机直连后端时能看图
        '/uploads': {
          target: proxyTarget,
          changeOrigin: true,
        },
        // 后台素材（工具图标、案例图）挂在后端 /media/**。
        // 不能用 /assets：那是 Vite 自己的打包产物目录，会撞车。
        '/media': {
          target: proxyTarget,
          changeOrigin: true,
        },
      },
    },
  })
})
