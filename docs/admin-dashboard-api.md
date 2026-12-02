# 管理端数据概览接口说明

> 核对日期：2026-10-24
> 后端项目：`D:\hub\backend-service`
> 后端 OpenAPI：`http://localhost:8080/v3/api-docs`

数据概览由两部分组成：

- 平台资源指标：前端并行读取 5 个既有管理接口并聚合；
- 全站统计：读取专用接口 `/api/admin/v1/dashboard/stats`，提供浏览量、Token 总消费和每日新增用户趋势。

## 1. 指标来源

| 指标 | Method | Path | 计数方式 |
| --- | --- | --- | --- |
| 网站浏览量 | `GET` | `/api/admin/v1/dashboard/stats` | `site_visits` 中当前站点全部访问次数 |
| 本站总消费 Token | `GET` | `/api/admin/v1/dashboard/stats` | 当前站点主对话与智能体消息的 `total_tokens` 总和 |
| 每日新增用户 | `GET` | `/api/admin/v1/dashboard/stats` | 当前站点按自然日统计的注册用户数 |
| 供应商 | `GET` | `/api/admin/v1/providers` | 数组长度；`status=ACTIVE` 为启用数 |
| 模型 | `GET` | `/api/admin/v1/models` | 数组长度；`status=ACTIVE` 为启用数 |
| 智能体 | `GET` | `/api/admin/v1/agents?page=0&size=1` | 分页响应中的 `total` |
| 站点 | `GET` | `/api/admin/v1/sites` | 数组长度；`status=ACTIVE` 为启用数 |
| Banner | `GET` | `/api/admin/v1/banners` | 数组长度；`status=ACTIVE` 为启用数 |

统计接口和资源接口使用相同的管理请求头：

```http
Accept: application/json
X-Admin-Key: <app.admin.api-key>
```

前端实现位于：

- `src/api/analytics.ts`
- `src/api/dashboardAdmin.ts`
- `src/router/index.ts`
- `src/views/admin/DashboardView.vue`
- `src/views/admin/components/DailyNewUsersChart.vue`

## 2. 前台访问上报

### 请求

```http
POST /api/v1/analytics/visits
Content-Type: application/json
```

```json
{
  "path": "/painting"
}
```

该接口为公开接口，不要求前台登录令牌。站点由后端 `ChannelResolver` 根据当前请求解析，不接受客户端指定站点 ID。

### 返回

```json
{
  "recorded": true
}
```

后台路径不会入库，返回：

```json
{
  "recorded": false
}
```

### 记录规则

- 每次前台 SPA 路由切换记录一次页面访问；
- 页面刷新会再记录一次；
- `path` 不能为空，必须以 `/` 开头，最大 512 字符；
- 入库前会去掉查询参数和 hash，例如 `/painting?size=large#preview` 记录为 `/painting`；
- `/admin` 及 `/admin/*` 由前端和后端双重排除；
- 只记录站点、路径和访问时间，不记录 IP、账号或浏览器指纹；
- 该指标是页面浏览量（PV），不是独立访客数（UV）。

前端在 `router.afterEach` 中上报，并使用 `keepalive`。上报失败会被静默忽略，不影响页面导航。

## 3. 管理端统计接口

```http
GET /api/admin/v1/dashboard/stats?days=30
X-Admin-Key: <app.admin.api-key>
Accept: application/json
```

`days` 可选，默认 `30`，允许范围 `1..90`。超出范围返回 `400`。

### 响应示例

```json
{
  "totalVisits": 128,
  "totalTokens": 9876543,
  "newUsers": {
    "days": 7,
    "daily": [
      { "date": "2026-10-18", "count": 0 },
      { "date": "2026-10-19", "count": 2 },
      { "date": "2026-10-20", "count": 0 },
      { "date": "2026-10-21", "count": 5 },
      { "date": "2026-10-22", "count": 1 },
      { "date": "2026-10-23", "count": 3 },
      { "date": "2026-10-24", "count": 0 }
    ]
  },
  "generatedAt": "2026-10-24T04:00:00Z"
}
```

### 统计口径

- 统计对象是后端配置的默认站点；
- `totalVisits` 是当前站点全部历史访问次数，不受 `days` 影响；
- `totalTokens` 是当前站点全部历史 Token 消费，不受 `days` 影响；
- Token 总量只汇总主对话 `chat_messages.total_tokens` 和智能体 `agent_chat_messages.total_tokens`，不包含其他业务表；
- 新增用户按 `Asia/Shanghai` 时区划分自然日；
- 日期范围为今天往前 `days - 1` 天至今天，共 `days` 条；
- 没有注册用户的日期会返回 `count: 0`，前端可直接按固定日期轴绘图；
- `generatedAt` 是服务端生成统计结果的时间。

## 4. 页面加载与失败行为

- 5 个平台资源请求并行执行，单项失败只影响对应卡片；
- 统计接口与资源接口独立加载，统计失败不会影响资源卡片；
- 单个资源接口失败时，该卡片显示 `—` 和“接口异常”，其他卡片继续展示；
- 统计接口首次失败时，两个核心指标显示 `—`，新增用户图表显示错误与重试按钮；
- 统计接口刷新失败时，核心指标保留上次结果并提示“刷新失败，保留上次结果”；
- 页面顶部汇总失败来源和服务端错误信息，不静默回退到演示数字；
- 新增用户图表支持近 7 天、近 30 天、近 90 天切换；
- 没有新增用户时显示空状态，不伪造柱形数据。

## 5. 数据表与迁移

后端迁移 `V41__site_visits.sql` 新增 `site_visits` 表：

| 字段 | 说明 |
| --- | --- |
| `id` | 自增主键 |
| `site_id` | 站点 ID，关联 `app_sites` |
| `path` | 规范化后的前台路径 |
| `visited_at` | 访问时间，默认当前时间 |

表上建立 `(site_id, visited_at)` 索引，用于按站点统计和后续时间范围查询。

## 6. 验收记录

2026-10-24 使用本机后端、Vite 和 Playwright 核对：

| 检查 | 结果 |
| --- | --- |
| 公开访问上报 | `POST /api/v1/analytics/visits` 返回 `200`，浏览量增加 |
| 后台访问排除 | `/admin` 路径返回 `recorded: false`，不写入访问记录 |
| 管理接口鉴权 | 未带 `X-Admin-Key` 返回 `401`，带有效密钥返回统计结果 |
| 统计响应 | 返回累计浏览量、累计 Token 和指定天数的零填充用户趋势 |
| 桌面端 `1440x900` | 核心指标、图表和资源卡片正常展示，90 天切换生效 |
| 桌面端滚动 | 主内容区可纵向滚动，最后一张资源卡片完整可达 |
| 移动端 `390x844` | 无横向溢出，核心卡片单列展示，图表可横向滚动，资源卡片可纵向滚动到达 |
| 空数据状态 | 趋势数据全为 0 时显示空状态，不渲染柱形 |
| 前台导航上报 | 非后台路由发送访问上报，后台路由只请求管理统计 |
