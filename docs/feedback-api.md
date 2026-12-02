# 意见反馈接口与页面

> 整理日期：2026-11-05
> 前端：`src/api/feedback.ts`、`src/views/feedback/FeedbackView.vue`、`src/views/chat/components/SideNav.vue`
> 后端：`com.hub.backend.modules.feedback`、迁移 `V90__user_feedback.sql`

## 1. 入口

左侧栏底部「意见反馈」，位于「当前余额」按钮**上方**（`SideNav.vue` 的 `.sider-wallet`）。
点击跳 `/feedback`，并把当前页地址拼成 `?from=/原路径`；反馈页把 `from` 写进 `pageUrl`，复现问题时有据可查。

反馈页不挂登录门：游客卡在登录/注册时正是最需要提反馈的人。带令牌提交时后端会顺带记录账号，匿名提交同样入库。

## 2. 接口

`POST /api/v1/feedback`（前缀取 `VITE_API_BASE_URL`，缺省 `/api/v1`）

请求体：

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `category` | string | 是 | 白名单 `FEATURE` / `BUG` / `BILLING` / `OTHER`，其它值 400 |
| `content` | string | 是 | 去空白后 10 ~ 2000 字 |
| `contact` | string | 否 | ≤ 120 字，邮箱 / QQ / 微信 |
| `pageUrl` | string | 否 | ≤ 512 字，来源页面 |

响应 `201`：

```json
{ "id": 12, "createdAt": "2026-11-05T11:20:31.123" }
```

失败：`400` 参数不合法（`content` 过短、`category` 不在白名单、字段超长）；`401` 仅当带了一个无效/过期令牌。

## 3. 管理端接口

前缀 `/api/admin/v1`，`X-Admin-Key` 同其它管理接口（`app.admin.api-key`）。

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/feedback` | 列表。参数 `status`（`NEW`/`HANDLED`，空=全部）、`category`、`keyword`（内容 / 联系方式 / 用户名 / 编号）、`page`（默认 1）、`pageSize`（默认 20，上限 100） |
| PUT | `/feedback/{id}/status` | body `{"status":"HANDLED"}`，`NEW`↔`HANDLED` 互切 |
| DELETE | `/feedback/{id}` | 删掉垃圾或重复提交；不存在返回 404 |

列表响应：

```json
{
  "list": [
    {
      "id": 4, "userId": null, "username": "", "category": "OTHER",
      "content": "…", "contact": "", "pageUrl": "/login",
      "status": "NEW", "createdAt": "2026-11-05T11:52:31.42"
    }
  ],
  "total": 4,
  "pendingCount": 4
}
```

`pendingCount` **不受筛选影响**（全库待处理数），所以顶部「待处理 N」不会因为切到「已处理」页签而变成 0。`username` 是读时解析的，游客或账号已删除时为空串。

状态只有两态：`NEW`（待处理）/ `HANDLED`（已处理）。走到三态（已读 / 已回复）时再加，`status` 列是 `VARCHAR(16)`，不需要改表。

后台页面：`/admin/feedback`（`src/views/admin/FeedbackManageView.vue`，菜单「意见反馈」，在「消息通知」下面）。表格里不显示来源页面，点「详情」在抽屉里看——列一多就要横向滚动，正文反而被挤成一条缝。

## 4. 存储

`user_feedback` 表：`id`、`user_id`（可空）、`site_id`（可空）、`category`、`content`、`contact`、`page_url`、`status`（默认 `NEW`）、`created_at`。

迁移：`V90__user_feedback.sql`（Flyway 版本必须连续，新增迁移要正好接在最大号之后）。

## 5. 验证

- 后端：`./mvnw -Dtest=FeedbackControllerTest test`（5 个用例：匿名/登录提交、字段裁剪、内容过短、类型越界、空白内容）
- 后端管理端：`./mvnw -Dtest=FeedbackAdminControllerTest test`（10 个用例：鉴权、排序与待处理数、状态/类型/关键词筛选、空筛选、非法状态、状态切换、404、删除）
- 前端：`pnpm type-check`、`pnpm build-only`
- 端到端：真 MySQL + 临时库跑完 90 个迁移后，无头 Edge 验证列表/抽屉/标记已处理/筛选/窄屏（脚本 `.workbuddy/verify/feedback-admin.mjs`）
