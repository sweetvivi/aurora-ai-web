# 免费工具（MikuTools 静态嵌入）后端说明

「免费工具」模块（`/free-tools` → `src/views/free-tools/FreeToolsView.vue`）把上游
`https://github.com/Ice-Hazymoon/MikuTools`（Nuxt 2 + Vue 2）静态生成后，
以 iframe 方式嵌入当前 Vue 3 前台，源码位于仓库根目录的 `mikutools/`。

## 为什么用 iframe

上游是 Vue 2 运行时，与前台 Vue 3 无法共存于同一页面，因此改为
「独立静态站点 + iframe 嵌入」，两侧互不干扰。

## 上游已做的改造

- `ssr: false` + hash 路由（`mode: 'hash'`），静态托管不需要服务端 rewrite。
- `build.publicPath: '/free-tools/'`，页面与资源统一挂在 `/free-tools/` 前缀下。
- 禁用 PWA 的 Service Worker 注册（`['@nuxtjs/pwa', { workbox: false }]`）。
  上游默认注册 `/sw.js` 且 scope 为 `/`，在子路径下既无效又会缓存旧产物。
- 移除作者标识、打赏 / 收款码、社交与友情链接、独立域名跳转、预览图等运行页面信息。
  `mikutools/LICENSE`（MIT）保留在源码里，页面不展示。
- iframe 内自动隐藏上游 navbar、footer、悬浮按钮等外壳（`layouts/default.vue` 的
  `.in-frames` 规则）。

## 重新构建与同步

```powershell
cd D:\workspace\web-app\mikutools
$env:NODE_OPTIONS = '--openssl-legacy-provider'   # Node 18+ 必需
npx nuxt generate
```

Nuxt 产物目录结构比较特殊：页面（`index.html` 等）在 `dist/` 根层，Webpack 资源
（`*.js`、`fonts/`、`icons/`、`img/`、`manifest.*.json`）在 `dist/free-tools/`。
前台实际按 `/free-tools/<file>` 请求，所以要把两层合并后再同步到 `public/free-tools/`：

```powershell
robocopy mikutools\dist .free-tools-build /E
robocopy mikutools\dist\free-tools .free-tools-build /E
cmd /c rmdir /s /q .free-tools-build\free-tools
robocopy .free-tools-build public\free-tools /MIR
cmd /c rmdir /s /q .free-tools-build
```

同步后确认 `public/free-tools/index.html` 中 preload 的 chunk 文件名与
`public/free-tools/` 根层实际文件一致（构建会重新生成 hash 文件名）。
`public/free-tools/` 需要纳入版本管理，`mikutools/node_modules`、`mikutools/dist`
由 `mikutools/.gitignore` 忽略。

最后重跑一次前台构建，让 `dist/free-tools/` 与静态资源保持同步：

```powershell
npx vue-tsc --build
npx vite build
```
