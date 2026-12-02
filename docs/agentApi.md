# Super Agent (超级智能体) Page API

超级智能体子页面：路由 `/super-agent`（智能体列表）与 `/super-agent/:agentId`（卡片详情对话），
二者都嵌套在 `ToolsShell` 之下（与绘画页 `/painting` 相同的接入方式），
所以进入子页面时，左侧全局导航侧栏与页面内的「所有会话」侧栏都保持可见。

后端地址 `http://localhost:18080`，在线接口文档 `http://localhost:18080/doc.html`（Knife4j），
接口前缀 `/api/v1`，全部接口需要 `Authorization: Bearer <token>`。

## 页面结构

| 区块 | 组件 | 说明 |
| --- | --- | --- |
| 顶栏 | `@/views/chat/components/TopBar.vue` | 复用对话页顶栏；对话专属控件已下沉到对话页工具栏，右上角「升级会员 / 通知 / 帮助 / 设置 / 账号 / 历史」保持原样；左插槽放「下载客户端 + 全局搜索框」 |
| 入口大卡 ×2 | `components/AgentEntryCard.vue` | props：`title/desc/visual(prompt\|flow)/features\|note/ctaLabel/disabled` |
| 工具条 | `components/AgentToolbar.vue` | 三个 Tab + 搜索框 + 热门搜索（`v-model:tab` / `v-model:keyword`） |
| 分类导航 | `components/AgentCategoryNav.vue` | props：`categories/active`，emit `select` |
| 智能体卡片 | `components/AgentCard.vue` | props：`agent`，emit `open` / `favorite`；点击进入 `/super-agent/:agentId` |
| 智能体会话 | `AgentChatView.vue` | 卡片详情页，嵌套在 `ToolsShell` 下，保留全局侧栏 + 页面内「所有会话」侧栏 |
| 接口层 | `@/api/agent.ts` | 列表 / 分类 / 详情 / 收藏 / 会话 / 消息 / 流式对话 |
| 视图模型 | `views/agent/data.ts` | 静态 Tab/热门搜索文案 + `Agent` → `AgentItem` 映射 |

## 已对接接口

| 接口 | Method | 用途 | 关键参数 |
| --- | --- | --- | --- |
| `/api/v1/agents` | `GET` | 智能体列表（分页） | `page`(0 基) `size` `categoryId` `keyword` `mine` `favorite` `hot` `scope` `sort`(`hot\|score\|latest`) |
| `/api/v1/agents/categories` | `GET` | 分类导航 | 返回 `{id,categoryKey,name,iconUrl,description,sortOrder}[]`（无计数） |
| `/api/v1/agents/{reference}` | `GET` | 智能体详情（`reference` 可为数字 ID 或 `sn`；会累加浏览量） | — |
| `/api/v1/agents/{id}/favorite` | `POST` / `DELETE` | 收藏 / 取消收藏 | 返回 `{agentId,favorite,favoriteCount}` |
| `/api/v1/agents/conversations` | `GET` | 会话列表 | `agentId` `page`(0 基) `size` |
| `/api/v1/agents/conversations/{id}` | `GET` | 会话摘要 | — |
| `/api/v1/agents/conversations/{id}/messages` | `GET` | 历史消息（游标分页，按 `id` 升序） | `cursor`(上次的 `nextCursor`) `size` |
| `/api/v1/agents/conversations/{id}` | `DELETE` | 删除会话 | 204 |
| `/api/v1/agents/{sn}/chat/stream` | `POST` | 流式对话（**路径必须用 `sn`，不是数字 ID**） | body `{model?, messages:[{role,content}], conversationId?, title?}` |
| `/api/v1/chat/requests/{requestId}/cancel` | `POST` | 停止生成（与普通对话共用请求注册表） | — |

## 流式对话 SSE 协议

`POST /agents/{sn}/chat/stream` 返回具名事件流：

| event | data | 说明 |
| --- | --- | --- |
| `message.created` | `{requestId, conversationId, messageId, model}` | 首帧；`conversationId` 用于回填当前会话 |
| `message.delta` | `{content}` | 增量正文 |
| `message.thinking` | `{content}` | 增量思考（推理模型） |
| `message.completed` | `{content}` | 完整正文 |
| `message.failed` | `{message}` | 失败原因 |
| `message.cancelled` | `{content}` | 已停止 |

## 数据与多轮上下文

- 列表按 Tab 映射：官方智能体 = `sort=score`；我创建的 = `mine=true`；我收藏的 = `favorite=true`；
  关键词搜索带 300ms 防抖。
- 后端 `AgentChatService.toCommand` **只把请求体里的 `messages`（外加智能体系统提示词）交给模型，
  不会自动带出历史**。因此多轮上下文由前端每轮把整段本地历史一起提交。
- 刷新恢复：会话与消息都落在后端；刷新后 `GET /agents/conversations` 列出会话，
  点击后 `GET /agents/conversations/{id}/messages` 拉回历史，`conversationId` 由此恢复。

## 约定

- 顶栏右侧只保留对话页 TopBar 原有内容，不新增静态设计稿里的用户信息。
- 列表页隐藏滚动条（`scrollbar-width: none` + `::-webkit-scrollbar { display:none }`），
  但保留滚动能力。
- `card-hover` 类定义在 `AgentView.vue` 的 scoped 样式里，因用在子组件上，用 `:deep()` 穿透。
- 后端未实现的「创建设计 / 多智能体蜂群 / 下载客户端 / 积分消耗规则」等入口点击给提示，不阻塞主流程。
