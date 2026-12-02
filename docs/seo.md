# 前端 SEO 配置

## 站点域名

正式域名在 `.env.production` 中配置：

```dotenv
VITE_PUBLIC_SITE_URL=https://example.com
```

- 填写时用于 canonical、Open Graph 和构建生成的 `sitemap.xml`、`robots.txt`。
- 留空时 canonical 和 Open Graph 自动使用浏览器当前访问域名。
- 留空时不会生成 `sitemap.xml`，因为 Sitemap 的 `<loc>` 必须是绝对 URL。
- 只填写站点 Origin，例如 `https://example.com`，不要添加路径或末尾斜杠。
- 修改后必须重新执行 `pnpm build`。

## 分享图

分享图可通过 `VITE_SEO_IMAGE_URL` 配置，建议使用可公开访问的 1200x630 图片：

```dotenv
VITE_SEO_IMAGE_URL=https://cdn.example.com/seo/share-cover.png
```

未配置时会使用项目当前的默认品牌图。

## 页面信息

- 页面标题、描述和关键词：`src/router/routes.ts`
- 默认标题、描述、品牌信息和结构数据：`src/router/seo.ts`
- Sitemap 收录页面：`vite.config.ts` 中的 `PUBLIC_ROUTES`
- 爬虫规则：`public/robots.txt`

## 部署要求

前端静态服务器需要将所有页面路由回退到 `index.html`。例如 Nginx：

```nginx
location / {
  try_files $uri $uri/ /index.html;
}
```

当前项目是单页应用，路由级 metadata 在 JavaScript 执行后生效。需要支持不执行 JavaScript 的抓取器时，应在后续增加公开页面预渲染或 SSR。
