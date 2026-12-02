# 顶部 Banner 管理与公开读取接口

> 整理日期：2026-10-19  
> 当前后端 OpenAPI：`http://localhost:8080/v3/api-docs`  
> 核对结果：后端 Banner 接口**已实现**，OpenAPI 已发布全部管理端 CRUD、启停与公开读取路径。  
> 前端实现：`src/api/bannerAdmin.ts`、`src/api/banner.ts`、`src/views/admin/BannerManageView.vue`。

## 0. 核对结论

2026-10-19 对运行中的 `http://localhost:8080` 完成核对：

- OpenAPI 包含 `GET/POST /api/admin/v1/banners`；
- OpenAPI 包含 `GET/PUT/DELETE /api/admin/v1/banners/{id}`；
- OpenAPI 包含 `PUT /api/admin/v1/banners/{id}/status`；
- OpenAPI 包含 `GET /api/v1/banners/current`；
- 后端集成测试 `BannerControllerTest` 覆盖 CRUD、筛选排序、校验、站点优先级、时间窗口和 OpenAPI 路径；
- 运行态冒烟结果为创建 `201`、详情 `200`、公开读取 `200`、停用后公开读取 `200 null`、删除 `204`、删除后详情 `404`。

## 1. 目标

后台可维护对话页顶部活动 Banner，支持：

- 多站点配置与全局兜底；
- 标题、正文、高亮词、按钮文案和跳转地址；
- 图片背景与纯文字样式；
- 启停、排序、定时开始和定时结束；
- 是否允许访客关闭；
- 公开接口返回当前生效的一条 Banner。

## 2. 接口总览

| 类型 | Method | Path | 说明 |
| --- | --- | --- | --- |
| 管理端 | `GET` | `/api/admin/v1/banners` | 查询全部 Banner，可按状态、站点筛选 |
| 管理端 | `POST` | `/api/admin/v1/banners` | 新增 Banner，成功返回 `201` |
| 管理端 | `GET` | `/api/admin/v1/banners/{id}` | 查询详情 |
| 管理端 | `PUT` | `/api/admin/v1/banners/{id}` | 整体更新 |
| 管理端 | `DELETE` | `/api/admin/v1/banners/{id}` | 删除，成功返回 `204` |
| 管理端 | `PUT` | `/api/admin/v1/banners/{id}/status` | 只更新启停状态 |
| 公开端 | `GET` | `/api/v1/banners/current` | 返回当前站点当前生效的一条 Banner，或 `null` |

管理端请求头必须携带：

```http
X-Admin-Key: <app.admin.api-key>
Accept: application/json
Content-Type: application/json
```

公开端不要求 `X-Admin-Key`。如果启用用户登录态，也**不应要求登录**，否则未登录访客看不到活动。

## 3. 数据模型

### 3.1 枚举

```text
BannerStatus = ACTIVE | DISABLED
```

- `ACTIVE`：允许参与公开接口选择，但仍受时间窗口约束。
- `DISABLED`：管理端可见，公开端永不返回。

### 3.2 响应 DTO

```json
{
  "id": 12,
  "name": "四周年会员活动",
  "title": "Aurora AI 四周年庆",
  "content": "会员低至 8 折，畅享全场模型与工具",
  "highlightText": "8 折",
  "buttonText": "查看活动",
  "linkUrl": "/user-center/points",
  "imageUrl": "/uploads/banner/anniversary.webp",
  "status": "ACTIVE",
  "siteId": 1,
  "startAt": "2026-10-20T00:00:00",
  "endAt": "2026-10-31T23:59:59",
  "dismissible": true,
  "sortOrder": 10,
  "createdAt": "2026-10-19T10:20:30",
  "updatedAt": "2026-10-19T10:20:30"
}
```

字段说明：

| 字段 | 类型 | 可空 | 说明 |
| --- | --- | --- | --- |
| `id` | number | 否 | 主键 |
| `name` | string | 否 | 后台内部名称，不在前台展示 |
| `title` | string | 否 | 前台主标题 |
| `content` | string | 否 | 前台正文，按纯文本渲染 |
| `highlightText` | string | 是 | `content` 中需要高亮的子串，不存在时不高亮 |
| `buttonText` | string | 是 | 跳转按钮文案；必须与 `linkUrl` 同时存在或同时为空 |
| `linkUrl` | string | 是 | 站内相对路径、`http(s)://` 地址或 `#` 锚点 |
| `imageUrl` | string | 是 | 背景图地址；空值使用前端内置深色渐变 |
| `status` | string | 否 | `ACTIVE` / `DISABLED`，缺省 `ACTIVE` |
| `siteId` | number | 是 | `null` 表示全局；非空时必须是存在的站点 ID |
| `startAt` | datetime | 是 | `null` 表示立即生效 |
| `endAt` | datetime | 是 | `null` 表示长期有效，结束时间不包含边界 |
| `dismissible` | boolean | 否 | 是否允许访客关闭，缺省 `true` |
| `sortOrder` | number | 否 | 数值越小越靠前，缺省 `0` |
| `createdAt` | datetime | 否 | 创建时间 |
| `updatedAt` | datetime | 否 | 更新时间 |

### 3.3 新增/更新请求 DTO

```json
{
  "name": "四周年会员活动",
  "title": "Aurora AI 四周年庆",
  "content": "会员低至 8 折，畅享全场模型与工具",
  "highlightText": "8 折",
  "buttonText": "查看活动",
  "linkUrl": "/user-center/points",
  "imageUrl": "/uploads/banner/anniversary.webp",
  "status": "ACTIVE",
  "siteId": 1,
  "startAt": "2026-10-20T00:00:00",
  "endAt": "2026-10-31T23:59:59",
  "dismissible": true,
  "sortOrder": 10
}
```

`PUT` 为整体替换。页面每次保存都会回填完整字段，因此后端可以按完整 DTO 覆盖。

## 4. 管理端接口

### 4.1 查询列表

```http
GET /api/admin/v1/banners
```

可选查询参数：

| 参数 | 类型 | 说明 |
| --- | --- | --- |
| `status` | string | `ACTIVE` / `DISABLED` |
| `siteId` | number | 指定站点；传 `0` 表示只查全局 |
| `keyword` | string | 可选，匹配 `name` / `title` / `content` |

响应：

```json
[
  {
    "id": 12,
    "name": "四周年会员活动",
    "title": "Aurora AI 四周年庆",
    "content": "会员低至 8 折，畅享全场模型与工具",
    "highlightText": "8 折",
    "buttonText": "查看活动",
    "linkUrl": "/user-center/points",
    "imageUrl": null,
    "status": "ACTIVE",
    "siteId": 1,
    "startAt": null,
    "endAt": null,
    "dismissible": true,
    "sortOrder": 10,
    "createdAt": "2026-10-19T10:20:30",
    "updatedAt": "2026-10-19T10:20:30"
  }
]
```

后端按 `sort_order ASC, id ASC` 返回。前端当前也会做一次本地排序，结果应保持一致。

### 4.2 新增

```http
POST /api/admin/v1/banners
```

请求体使用第 3.3 节 DTO。成功返回 `201` 和完整响应 DTO。

### 4.3 查询详情

```http
GET /api/admin/v1/banners/{id}
```

- 成功：`200`，返回完整响应 DTO。
- 不存在：`404`。

### 4.4 更新

```http
PUT /api/admin/v1/banners/{id}
```

请求体使用第 3.3 节 DTO。成功返回 `200` 和更新后的完整响应 DTO。

### 4.5 删除

```http
DELETE /api/admin/v1/banners/{id}
```

- 成功：`204`，无响应体。
- 不存在：`404`。

Banner 没有其他表外键引用，使用物理删除即可。若需要审计，可另加操作日志，不必保留软删除。

### 4.6 启停

```http
PUT /api/admin/v1/banners/{id}/status
Content-Type: application/json

{"status":"DISABLED"}
```

只更新 `status` 和 `updated_at`，避免整体 PUT 覆盖其他并发修改。成功返回 `200` 和完整响应 DTO。

## 5. 公开读取接口

```http
GET /api/v1/banners/current
```

可选请求头：

```http
app-name: default
```

站点解析优先级建议：

1. 有 `app-name` 时，按 `sites.site_key` 查找启用站点；
2. 否则按请求 `Host` 匹配 `sites.domain`；
3. 仍无法解析时，只使用 `site_id IS NULL` 的全局 Banner。

候选条件：

```text
status = 'ACTIVE'
AND (site_id = resolvedSiteId OR site_id IS NULL)
AND (start_at IS NULL OR start_at <= NOW())
AND (end_at IS NULL OR end_at > NOW())
```

选择顺序：

```text
站点专属 Banner 优先于全局 Banner
THEN sort_order ASC
THEN id ASC
LIMIT 1
```

等价 SQL：

```sql
SELECT *
FROM site_banners
WHERE status = 'ACTIVE'
  AND (site_id = :siteId OR site_id IS NULL)
  AND (start_at IS NULL OR start_at <= NOW())
  AND (end_at IS NULL OR end_at > NOW())
ORDER BY CASE WHEN site_id = :siteId THEN 0 ELSE 1 END,
         sort_order ASC,
         id ASC
LIMIT 1;
```

没有生效 Banner 时返回 `200` 和 JSON `null`：

```json
null
```

不要返回 `204`，虽然前端能处理空响应，但 `200 + null` 更明确，也更容易在网关和 CDN 中缓存。

建议响应头：

```http
Cache-Control: public, max-age=30, stale-while-revalidate=60
```

这样运营修改后最多约 30 秒在新请求中生效。管理端写操作不需要缓存。

## 6. 校验规则

| 字段 | 规则 |
| --- | --- |
| `name` | trim 后 1 到 80 字符 |
| `title` | trim 后 1 到 80 字符 |
| `content` | trim 后 1 到 240 字符；保存纯文本，不保存 HTML |
| `highlightText` | 可空；trim 后最多 80 字符 |
| `buttonText` | 可空；trim 后最多 20 字符 |
| `linkUrl` | 可空；最多 1000 字符；只允许 `http://`、`https://`、`/`、`#` 开头 |
| `imageUrl` | 可空；最多 1000 字符；只允许 `http://`、`https://`、`/` 开头 |
| `status` | 只能为 `ACTIVE` 或 `DISABLED`，缺省 `ACTIVE` |
| `siteId` | 可空；非空时站点必须存在 |
| `startAt` / `endAt` | 可空；同时存在时必须 `startAt < endAt` |
| `dismissible` | 布尔值，缺省 `true` |
| `sortOrder` | 整数，`0 <= sortOrder <= 100000`，缺省 `0` |
| 按钮组合 | `buttonText` 与 `linkUrl` 必须同时有值或同时为空 |

安全要求：

- 正文按纯文本存储和返回，前端不会用 `v-html` 渲染。
- 拒绝 `javascript:`、`data:` 等危险 URL scheme。
- 图片地址只负责展示，不应由服务端代用户请求 URL，避免 SSRF。
- 管理端统一由 `X-Admin-Key` 保护；公开端只输出已发布字段。

## 7. 错误响应

沿用现有 Java `ApiError`：

```json
{
  "timestamp": "2026-10-19T10:30:00",
  "status": 400,
  "error": "Bad Request",
  "message": "Banner 参数校验失败",
  "path": "/api/admin/v1/banners",
  "details": {
    "title": "标题不能为空",
    "endAt": "结束时间必须晚于开始时间"
  }
}
```

| 状态码 | 场景 |
| --- | --- |
| `400` | 字段校验失败、站点不存在、时间窗口非法 |
| `401` | 缺少或错误的 `X-Admin-Key` |
| `403` | 后台密钥被禁用或权限策略拒绝 |
| `404` | Banner 不存在；旧版本后端可能对管理路径返回 404 |
| `500` | 服务端异常 |

当前后端不会对 Banner 管理路径返回“未实现”404。前端仍保留旧后端兼容逻辑：管理接口 404 时切换本机草稿；`401` / `403` / `5xx` 会显示接口不可用，但不会影响供应商与模型接口。

## 8. 数据库实现

```sql
CREATE TABLE site_banners (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  site_id BIGINT NULL,
  name VARCHAR(80) NOT NULL,
  title VARCHAR(80) NOT NULL,
  content VARCHAR(240) NOT NULL,
  highlight_text VARCHAR(80) NULL,
  button_text VARCHAR(20) NULL,
  link_url VARCHAR(1000) NULL,
  image_url VARCHAR(1000) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
  start_at DATETIME NULL,
  end_at DATETIME NULL,
  dismissible TINYINT(1) NOT NULL DEFAULT 1,
  sort_order INT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_banner_public (status, site_id, start_at, end_at, sort_order, id),
  CONSTRAINT fk_banner_site
    FOREIGN KEY (site_id) REFERENCES app_sites(id)
    ON DELETE CASCADE
);
```

设计说明：

- **不需要唯一键**：同一站点允许同时存在多条 Banner，靠状态、时间窗口和排序选择。
- `site_id = NULL` 是全局兜底，不属于某个站点。
- 索引覆盖公开接口最常用的 `status + site_id + 时间窗口 + 排序`。
- 若数据库不支持 `CHECK`，时间窗口关系在服务层校验。

## 9. 后端实现状态

当前实现模块：

```text
modules/admin/banner/
  BannerAdminController.java        // /api/admin/v1/banners
modules/banner/
  PublicBannerController.java       // /api/v1/banners/current
  BannerService.java
  repository/SiteBannerRepository.java
  SiteBannerEntity.java
  dto/BannerRequest.java
  dto/BannerResponse.java
  dto/BannerStatusRequest.java
```

迁移脚本：`src/main/resources/db/migration/V17__site_banners.sql`。

实际调用流程：

1. `BannerAdminController` 通过 `AdminGuard` 校验 `X-Admin-Key`；
2. `BannerService` 做 trim、长度、URL scheme、按钮组合、站点存在性和时间窗口校验；
3. `SiteBannerRepository` 保存并按 `sortOrder ASC, id ASC` 查询；
4. 管理端返回统一 `BannerResponse`；
5. `PublicBannerController` 通过 `ChannelResolver` 解析站点，再选择站点专属或全局 Banner；
6. 公开接口返回 `Cache-Control: public, max-age=30, stale-while-revalidate=60`。

图片上传不是本接口的阻塞项：

- 第一版允许管理员填写已有 `/uploads/...` 或 CDN URL；
- 后续可增加 `POST /api/admin/v1/banners/images`（`multipart/form-data`），返回 `{ "url": "/uploads/banner/xxx.webp" }`；
- 不建议复用必须用户登录的 `/api/v1/files`，因为管理端登录态与前台用户 token 是两套体系。

## 10. 请求示例

新增：

```bash
curl -X POST 'http://localhost:8080/api/admin/v1/banners' \
  -H 'X-Admin-Key: local-admin-key' \
  -H 'Content-Type: application/json' \
  -d '{
    "name": "四周年会员活动",
    "title": "Aurora AI 四周年庆",
    "content": "会员低至 8 折，畅享全场模型与工具",
    "highlightText": "8 折",
    "buttonText": "查看活动",
    "linkUrl": "/user-center/points",
    "imageUrl": null,
    "status": "ACTIVE",
    "siteId": 1,
    "startAt": null,
    "endAt": null,
    "dismissible": true,
    "sortOrder": 10
  }'
```

启停：

```bash
curl -X PUT 'http://localhost:8080/api/admin/v1/banners/12/status' \
  -H 'X-Admin-Key: local-admin-key' \
  -H 'Content-Type: application/json' \
  -d '{"status":"DISABLED"}'
```

公开读取：

```bash
curl 'http://localhost:8080/api/v1/banners/current' \
  -H 'app-name: default'
```

## 11. 前端行为对照

| 场景 | 前端行为 |
| --- | --- |
| 管理接口 `200` | 走真实 CRUD |
| 管理接口 `404` | 仅兼容旧后端；显示接口未提供，使用 `localStorage.boundary_admin_banner_offline` 草稿 |
| 管理接口 `401/403/5xx` | 显示接口不可用，继续使用本机草稿 |
| 公开接口有数据 | 对话页顶部显示 Banner |
| 公开接口返回 `null` | 不显示 Banner，页面布局与原来一致 |
| 访客点击关闭 | 写入 `localStorage.boundary_banner_dismissed_{id}`，刷新后不再显示同一条 |
| `dismissible=false` | 不显示关闭按钮 |
| 图片地址 | 经 `resolveMediaUrl` 处理本机 `/uploads/...` 历史地址 |

## 12. 验收清单

- [x] `POST` 新增后能在列表和 `GET /banners/{id}` 读到完整字段。
- [x] `PUT` 更新所有字段，包括 `null` 清空。
- [x] `PUT /status` 只改变状态，不影响其他字段。
- [x] `DELETE` 返回 `204`，再查返回 `404`。
- [x] 公开接口只返回 `ACTIVE` 且处于时间窗口内的数据。
- [x] 站点专属 Banner 优先于全局 Banner。
- [x] 同优先级按 `sortOrder`、`id` 稳定选择。
- [x] 开始时间未到、结束时间已过、状态停用均不返回。
- [x] 无数据返回 `200 null`。
- [x] `javascript:` / `data:` 链接被拒绝。
- [x] 401、400、404 的错误结构与现有 `ApiError` 一致。

验收依据：`BannerControllerTest` 自动化测试，以及 2026-10-19 运行态 CRUD / current 冒烟。
