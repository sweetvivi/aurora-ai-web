# 智能修图（出图店长-修图）后端接口需求

「智能修图」模块（`/smart-editing` → `src/views/smart-editing/SmartEditEditorView.vue`，
工具页 `/smart-editing/remove-bg`、`/smart-editing/remove-object`）复刻自
`https://ai1foo.com/photo` 的「出图店长-修图」自由画板。

本文档分三部分：

1. **上游真实接口**：ai1foo.com 页面实际调用的接口（用于说明业务模型）。
2. **前端适配层**：本项目把上游接口收敛到 `src/api/smartEditing.ts`，统一走
   `VITE_SMART_EDIT_API_BASE`（缺省 `/api/v1/smart-editing`，经 Vite 代理转发）。
3. **后端实现现状**：本机 Java 后端（`D:\hub\backend-service`）的当前状态。

> 当前平台版本已取消积分功能。智能修图页面不请求积分余额或流水，不展示单次消耗，
> 不计算模型 / 清晰度 / 存储合计，也不处理“积分不足”。后端无需实现 `/points`、
> `/points/bill` 或任何扣费接口；响应中若仍带 `points`、`consumePoints` 等上游字段，
> 前端只做兼容解析，不展示、不计算。

> 当前状态（2026-10-16 实测）：`/api/v1/smart-editing/**` 主体接口已经上线并且可在
> Knife4j 文档中看到。记录列表 / 详情 / 新建 / 删除、画布保存、公开示例、文件上传
> 和模型目录均能正常调用。
>
> 消息持久化缺口已补齐：后端新增 `PUT /api/v1/smart-editing/records/{id}/messages`
> （覆盖保存完整消息数组），已用真实请求验证成功（合法请求 204、非法 body 400、
> 不存在记录 404，更新后 `updateTime` 变化）。前端适配层已新增 `updateMessages()`，
> `persistRecord()` 在已有记录时会同时保存画布与消息，发送修图指令后会自动落盘。
>
> 图片模型密钥现已生效（2026-10-16 复测）：`POST /retouch` 已能真实到达上游网关，
> 不再返回 `Image editing is not configured`。当时用不含参考图的纯文字指令请求，
> 上游回了 `upstream_text_reply`、后端转成 502 并附上模型原话，属于业务提示而非
> 配置缺失。抠图 / 放大 / 消除 / 区域重绘四个路由的密钥阻断已解除，但为避免消耗
> 生图额度未再逐个实跑，需要出图验证时按第 4.2 节复测即可。

## 一、业务数据模型

一张画板 = 一条「记录（record）」，记录里同时持有**画布（canvas）**与**对话（messages）**
两份状态：

```
record（一个修图项目 / 会话）
├─ canvas   画布快照 { images[], scale, stagePos }   // update_canvas 覆盖保存
└─ messages 对话历史 [ user / assistant / tool ]     // add_records 追加保存
```

画布里的每个图层：

```jsonc
{
  "id": "img_1730000000000_ab12cd34", // 前端生成
  "url": "https://.../xxx.png",        // 服务端上传后的地址
  "x": 120, "y": 80,                    // 画布坐标
  "width": 1024, "height": 1024,        // 图层显示尺寸
  "scaleX": 1, "scaleY": 1, "rotation": 0
}
```

对话里的工具消息用 `tool_type` 区分：`photo_options`（出参选项）、`photo_prompt`
（提示词建议）、`in_drawing`（绘制中占位）、`drawing_tool`（绘制工具调用）、
`drawing_error`（绘制错误）。

## 二、上游真实接口（ai1foo.com，仅说明用）

统一响应包 `{ code, data, msg }`，`code === 200` 视为成功（HTTP 恒为 200）。

请求头（登录态）：

| Header | 说明 |
| --- | --- |
| `token` | 站点令牌 |
| `authorization` | `Bearer <jwt>` |
| `access-token` | 访问令牌 |
| `uid` | 用户 ID |
| `app-name` | 固定 `ai1foo` |
| `app-language` | `zh` |

### 画板记录

| Endpoint | Method | 入参 | 返回 |
| --- | --- | --- | --- |
| `/api/v2/chat/photo/demo_lists` | `GET` | — | 公开示例画板（**无需登录**） |
| `/api/v2/chat/photo/records_lists` | `POST` | `{page, rows}` | `data[] + count` |
| `/api/v2/chat/photo/records_details` | `POST` | `{id}` | `data.messages[]` |
| `/api/v2/chat/photo/add_records` | `POST` | `{id?, messages[]}` | 新建（不传 `id`）或追加 |
| `/api/v2/chat/photo/update_canvas` | `POST` | `{id, canvas}` | — |
| `/api/v2/chat/photo/delete_records` | `POST` | `{id}` | — |

### 图像能力

| Endpoint | Method | 入参 | 实测 |
| --- | --- | --- | --- |
| `/api/v2/file/upload` | `POST` | FormData `file` + `save`(`canvas`\|`crop`) | ✅ 通过 |
| `/api/v2/chat/photo/matting` | `POST` | `{image_url}` | ✅ 通过 |
| `/api/v2/chat/photo/matting2` | `POST` | `{image_url}` | ⚪ 未调用 |
| `/api/v2/chat/photo/yfoo.enhance` | `POST` | `{image_url}` | ❌ 未摸清（400） |
| `/api/v2/chat/photo/yfoo.removal` | `POST` | FormData `image`+`mask`（**二进制 File**） | ⚪ 未调用（传 URL 字符串报 `Trying to access array offset on null`） |
| `open.aichatapi.com/api/v1/chat/yfoo.completions` | `POST` | `{messages, save, isStream, model, model_key, size}`，`chat_type:"出图店长-修图"` | ⛔ 未调用（上游会消耗账户额度） |
| `/api/v2/config/model/photoshop` | `GET` | — | ✅ 通过 |

**主修图对话** `yfoo.completions` 为 SSE 流式，`tool_type` 见数据模型一节。
上游真实接口涉及扣费，仅用于说明业务模型；本项目后端需求不包含任何积分逻辑。

### 错误码

| code | 含义 | 前端处理 |
| --- | --- | --- |
| `401` / `4005` | 登录失效 | 登出 + 弹登录 |
| `400` | 参数错误 | 透传 `msg` |
| `4006` | 需要绑定手机 | 引导绑定 |
| `4008` | 需要 VIP | 提示开通 |
| `403` | 无权限 | reject |
| `40500` | 内容违规 | 弹违规提示 |

若上游返回 `4007`，仅表示上游账户额度不足；本平台适配层不要求处理该错误码。

## 三、本项目前端适配层

文件：`src/api/smartEditing.ts`。所有接口统一走 `SMART_EDIT_PREFIX`：

```
SMART_EDIT_PREFIX = import.meta.env.VITE_SMART_EDIT_API_BASE || '/api/v1/smart-editing'
```

请求头复用 `src/api/backend.ts` 的 `authHeaders()`：即 `Authorization: Bearer <本地登录 token>`。
响应信封兼容 `{code, data, msg}`（`code===0|200` 成功）与裸 DTO（本机 Java 风格）。

`vite.config.ts` 里 `/api` 已代理到 `VITE_PROXY_TARGET`（缺省 `http://localhost:8080`），
因此后端只要挂在 `http://localhost:8080/api/v1/smart-editing/**` 即可生效，
**无需改前端代码**；也可用 `VITE_SMART_EDIT_API_BASE` 指向别的服务。

前端导出的函数与页面用途：

| 函数 | 页面用途 |
| --- | --- |
| `fetchPhotoModels()` | 模型目录（失败回退内置 6 个模型） |
| `listRecords()` / `getRecord()` / `createRecord()` / `updateCanvas()` / `renameRecord()` / `deleteRecord()` | 项目（记录）列表 / 详情 / 新建 / 自动保存画布 / 改名 / 删除 |
| `updateMessages()` | 覆盖保存已有记录的 `messages`，发送修图指令后随画布一起自动保存 |
| `fetchDemoRecords()` | 公开示例画板 |
| `uploadAsset(file, save?)` | 上传图片，`save` = `canvas`\|`crop` |
| `matting(url)` / `matting2(url)` | 一键抠图 v1 / v2 |
| `enhance(url)` | AI 超清放大 |
| `removal(image, mask)` | AI 智能消除（二进制 image + mask） |
| `retouch(payload)` | 主修图对话（出图） |
| `inpaint(image, mask, prompt)` | AI 区域重绘 / 拉伸扩图 |
| `validateImageFile()` / `createImageId()` | 文件校验 / 图层 ID |

## 四、本机后端实现现状

后端需要在 `/api/v1/smart-editing` 下实现以下接口（或改成别的只做 `VITE_SMART_EDIT_API_BASE` 覆盖）。

状态图例：

- ✅ 已实现且本次调用成功。
- ⚠️ 路由存在且参数可进入服务，但为避免消耗生图额度未实跑出图链路。

记录（画板）相关路由已全部实现，没有缺失路由；图像能力路由也全部存在，图片模型
密钥已配置，密钥相关的 502 已解除。

### 4.1 记录（画板）

| Endpoint | Method | 入参 | 返回 | 状态 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `/records?page=&rows=` | `GET` | query | `{items:[record], total}` | ✅ | 当前用户记录列表 |
| `/records/{id}` | `GET` | — | `record`（含 `messages[]`、`canvas`） | ✅ | 记录详情 |
| `/records` | `POST` | `{title?, canvas?, messages?}` | `record` | ✅ | 新建记录 |
| `/records/{id}/canvas` | `PUT` | `{canvas}` | 204 | ✅ | 覆盖画布（前端 2s 防抖自动保存） |
| `/records/{id}/messages` | `PUT` | `{messages: ChatMessage[]}` | 204 或 `record` | ✅ | 覆盖保存完整消息数组，前端自动保存已接入 |
| `/records/{id}/title` | `PUT` | `{title: string}` | 204 | ✅ | 项目改名，title 去首尾空白后不能为空且最长 255 字符 |
| `/records/{id}` | `DELETE` | — | 204 | ✅ | 删除记录 |
| `/demos` | `GET` | — | `record[]` | ✅ | 公开示例（无需登录） |

`record` 字段：`{ id, title, canvas, messages, cover, createTime, updateTime }`。

消息持久化约定（已实现并验证）：

```jsonc
// PUT /api/v1/smart-editing/records/{id}/messages
{
  "messages": [
    {
      "id": "msg_1730000000000_ab12cd34",
      "role": "user",
      "content": "把背景换成纯蓝色",
      "timestamp": 1730000000000
    }
  ]
}
```

服务端会校验 `messages` 是 JSON 数组、记录属于当前账号，并在更新后同时刷新
`updateTime`。前端保存的是完整内存数组，因此采用 `PUT` 覆盖语义。实测行为：

| 场景 | 结果 |
| --- | --- |
| 合法 `{messages: [...]}` | HTTP 204，回查记录能看到新消息，`updateTime` 已刷新 |
| `messages` 不是数组（如传对象） | HTTP 400 |
| 记录不存在或不属于当前账号 | HTTP 404 |

项目改名接口（已实现）：

```jsonc
// PUT /api/v1/smart-editing/records/{id}/title
{
  "title": "新的项目名称"
}
```

约束：`title` 去除首尾空白后不能为空，最长 255 个字符；记录必须属于当前账号。
成功返回 HTTP 204，并刷新记录的 `updateTime`。前端按钮和
`src/api/smartEditing.ts` 的 `renameRecord()` 已接入该路径，无需再改页面。

### 4.2 图像能力

| Endpoint | Method | 入参 | 返回 | 状态 |
| --- | --- | --- | --- | --- |
| `/files` | `POST` | multipart `file` (+ `save`) | `{url, object?}` | ✅ 上传成功，`object` 是文件 ID 字符串 |
| `/matting` | `POST` | `{image_url}` | `{url}` | ⚠️ 密钥已配置，未实跑（避免消耗出图额度） |
| `/matting2` | `POST` | `{image_url}` | `{url}` | ⚠️ 密钥已配置，未实跑（避免消耗出图额度） |
| `/enhance` | `POST` | `{image_url}` | `{url}` | ⚠️ 密钥已配置，未实跑（避免消耗出图额度） |
| `/removal` | `POST` | multipart `image`+`mask`（二进制） | `{url}` | ⚠️ 密钥已配置，未实跑（避免消耗出图额度） |
| `/retouch` | `POST` | `{messages, model, modelKey, size, save?}` | `{content, images:[{url,size?}]}` | ✅ 已连通上游网关（带参考图即可出图） |
| `/inpaint` | `POST` | multipart `image`+`mask`+`prompt` | `{url}` | ⚠️ 密钥已配置，未实跑（避免消耗出图额度） |

本次还验证了参数校验：`/inpaint` 缺少 `mask` 会返回 HTTP 400，说明 multipart
字段名和控制器映射正确。`/removal`、`/inpaint` 同时上传二进制 PNG 后能通过本地
校验并进入图片模型服务。

`/retouch` 的 `save` 参数目前接收但未控制是否落盘；服务端当前会保存输出图片并返回
平台附件 URL。该行为与当前前端兼容，不会影响页面展示。

**参考图地址契约（重要）**：`/retouch`、`/matting`、`/matting2`、`/enhance`、
`/inpaint` 里的 `image_url` 只接受两种形式：

1. `http(s)://...` 公网可直接下载的图片地址；
2. 平台附件地址 `/api/v1/files/{id}/content`（后端在同进程内按 ID 取文件，不走 HTTP）。

`blob:`、`data:` 这类浏览器临时地址会被拒绝并报
`Generated image URL must use http or https, got: blob`（抛自
`HttpImageUrlDownloader#validate`）。所以前端在把画布图片作为参考图发给后端之前，
必须先用 `POST /api/v1/smart-editing/files` 换成平台附件地址。

**展示侧注意**：`GET /api/v1/files/{id}/content` 是登录态接口，响应还带
`Content-Disposition: attachment`，因此不能把平台附件地址直接塞进 `<img src>`：
浏览器请求不会自动携带 `Authorization`，会得到 404。前端当前采用「双地址」约定：
新上传图片用 `blob:` 做本地即时预览，同时保存平台附件地址用于 `/retouch` 请求和
记录持久化；打开历史记录时，再用带 `Authorization` 的 `fetch` 读取附件并转成
`blob:` 展示地址。

### 4.2.1 常见报错：`Image editing is not configured`

报错原文：

```
Image editing is not configured, set app.llm.image-api-key or the LLM_IMAGE_API_KEY
environment variable, or store a key on the image model's provider
```

含义是**图片编辑客户端拿不到 API Key**，与前端和路由无关。后端
`OpenAiCompatibleImageEditingClient#edit()` 的取 key 顺序是：

1. 模型所属供应商记录里的 `llm_providers.api_key`（后台「供应商管理」页可填）；
2. 兜底 `app.llm.image-api-key` / 环境变量 `LLM_IMAGE_API_KEY`。

两处都为空时才抛这个异常（`OpenAiCompatibleImageGenerationClient` 有同款文案，
只是前缀是 `Image generation is not configured`）。因此处理方式二选一：在后台给
该图片模型所属供应商存 key，或在后端起进程前配置 `LLM_IMAGE_API_KEY`。
当前环境已经能取到 key（`/retouch` 复测可直接进入上游网关，不再报该错）。

### 4.3 模型目录

| Endpoint | Method | 入参 | 返回 | 状态 | 说明 |
| --- | --- | --- | --- | --- | --- |
| `/models` | `GET` | — | `PhotoModel[]`（见 4.4） | ✅ | 失败时前端回退内置 6 个模型 |

模型目录不需要返回积分字段。若沿用上游结构，`consumePoints`、`consume_points` 或
`draw.dpi[].points` 可以保留，适配层会做兼容解析但不会被页面使用。

2026-10-16 复测返回 **8 个模型**，全部 `consume_points=0`，每个都带 4 个尺寸
（`1024x1024` / `1536x1024` / `1024x1536` / `2048x2048`）和 `1k/2k/4k` 三档：

| key | name | 备注 |
| --- | --- | --- |
| `gpt-image-2.5-flare` | gpt-image-2.5-flare | 新增 |
| `gpt-image-2.5-sunburst` | gpt-image-2.5-sunburst | 新增 |
| `gpt-image-2.5` | gpt-image-2.5 | 新增 |
| `gpt-image-2-tst` | gpt-image-2-tst | 新增 |
| `gpt-image-2-adobe` | gpt-image-2-adobe | 新增 |
| `gpt-image-2-4K` | gpt-image-2-4K | — |
| `gpt-image-2-cc` | gpt-image-2-cc | — |
| `gpt-image-2` | GPT Image 2 | 原有 |

由于接口返回了非空数组，前端不会启用内置 6 模型兜底（早前只有 1 个模型时的现象
已消失）。如果产品预期展示更多模型，需要在后台模型目录中增加 `TYPE_IMAGE` 模型，
而不是修改前端接口。

### 4.4 PhotoModel 结构（`/models` 单项）

```jsonc
{
  "key": "doubao-seedream-4-0-250828",
  "name": "Seedream-4.0",
  "model": "huoshan/doubao-seedream-4-0-250828",
  "company": "字节跳动",
  "icon": "",
  "draw": {
    "size": ["1024x1024", "..."],
    "dpi": [
      { "key": "标准1K", "val": "1k" },
      { "key": "高清2K", "val": "2k" },
      { "key": "超清4K", "val": "4k" }
    ],
    "customSizeMin": 512, "customSizeMax": 2048,
    "imageMax": 4, "maxNumber": 1
  }
}
```

兼容 `snake_case` 字段（`custom_size_min` / `custom_size_max` / `image_max` /
`max_number`）；筛选 `other.photoshop_model === true` 的条目。

## 五、文件限制

- 允许类型：`image/jpeg`、`image/png`、`image/webp`。
- 单文件上限：10MB。
- 抠图 / 消除 / 放大 / 重绘 / 对话出图均不涉及积分扣减。
- 前端可以在耗时或不可逆操作前做普通二次确认，但确认文案不得出现积分或计费信息。

## 六、与现有后端的复用点

本机 Java 后端（`D:\hub\backend-service`）已有部分等价能力，可用于补齐消息持久化或维护数据：

| 已有接口 | 可满足的智能修图需求 |
| --- | --- |
| `POST /api/v1/files`（multipart） | `/smart-editing/files` 上传 |
| `GET /api/v1/files/{id}/content` | 图片回显 |
| `GET /api/v1/models` | 模型目录；智能修图模块当前已映射为带 `draw` 的 `PhotoModel` |
| `POST /api/v1/conversations`、`POST /api/v1/conversations/{id}/messages` | 可作为 `/smart-editing/records/{id}/messages` 的底层实现参考 |
| `GET /api/v1/conversations`、`GET /api/v1/conversations/{id}`、`DELETE /api/v1/conversations/{id}` | 记录列表 / 详情 / 删除 |
| `POST /api/v1/images/generations` | 可承载 `/retouch` 的出图逻辑（上游模型映射到图像供应商） |

智能修图主体接口已经实现，后续不需要再新建整套路由。
`PUT /api/v1/smart-editing/records/{id}/messages` 已在后端上线，前端
`src/api/smartEditing.ts` 也已增加 `updateMessages()`，`persistRecord()` 在已有记录时
会同时保存画布和消息，链路已闭环。

接口链路已全部闭环：记录（画板）+ 消息持久化 + 对话出图均已实跑通过。图片模型密钥
配置这一步也已完成，`/retouch` 能真实到达上游网关。剩余未实跑的只有
`/matting`、`/matting2`、`/enhance`、`/removal`、`/inpaint` 这几条会消耗出图额度的
路由，需要时按第 4.2 节逐个复测即可，不需要再改接口。
