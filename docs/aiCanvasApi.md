# AI Canvas Backend API

本文档定义本地 `/canvas` 页面（`src/views/ai-canvas/AiCanvasView.vue`）对接
AI 画布所需的后端接口。接口适配层在 `src/api/aiCanvas.ts`，默认前缀为：

```text
/api/v1/ai-canvas
```

可通过 `VITE_AI_CANVAS_API_BASE` 覆盖。当前本机后端还没有这套画布专用接口，
前端会在接口返回 `404/405/501/502/503/504` 或网络不可达时按本文末尾的兜底矩阵
降级到平台已有能力或浏览器本地存储；工作流保存、素材库、灵感画板等非生成能力
即使后端缺失也能继续体验，但视频生成、视频裁剪、分镜合成和本地模型必须等后端补齐。

## 鉴权

前端优先使用平台已有登录态：

```http
Authorization: Bearer <platform-access-token>
```

为兼容参考站 TwitCanva 的请求方式，前端也可能同时携带以下可选请求头：

```http
uid: <platform-user-id>
access-token: <platform-access-token>
token: <platform-token>
appid: <app-id>
app-name: <app-name>
```

后端应以 `Authorization` 解析出的登录用户为准，不要信任前端传入的 `uid`。画布接口
不应要求 Cookie，也不应把 access token 放在查询参数里；参考站父页只负责若从 iframe
透传登录态，也应由同源后端完成校验，不能把外部 URL 参数直接当成有效身份。

无需登录的接口只有：

```text
GET /public-workflows
GET /public-workflows/{id}
```

> 注意：本机后端目前**没有实现上述鉴权**，除公开示例外的接口不带凭据也能读写，详见文末
> 「实测后端问题清单（待修）」P0-1。

## 通用响应

成功时优先返回裸 DTO。`src/api/aiCanvas.ts` 也兼容：

```json
{
  "code": 0,
  "data": {}
}
```

失败响应：

```json
{
  "code": 4007,
  "msg": "POINTS_NOT_ENOUGH",
  "title": "积分不足"
}
```

> 注意：本机后端目前返回的是 Spring 默认错误结构（`status` / `error` / `message` / `path`），
> 没有这里的 `code` / `msg` / `title`，详见文末「实测后端问题清单（待修）」P1-2。

前端识别的业务码：

| 后端 code / HTTP | 前端 code | 页面表现 |
| --- | --- | --- |
| `401`、`4005`、`TOKEN_INVALID` | `NEED_LOGIN` | 提示重新登录 |
| `4006`、`PHONE_NOT_BOUND` | `NEED_BIND_PHONE` | 提示先绑定手机号 |
| `4007`、`POINTS_NOT_ENOUGH` | `POINTS_NOT_ENOUGH` | 提示积分不足 |
| `404`、`NOT_FOUND` | `NOT_FOUND` | 资源不存在 |
| `404/405/501/502/503/504` 或无响应 | `UNAVAILABLE` | 前端按兜底矩阵降级 |
| 其他 `>=400` | `GENERATION_FAILED` | 生成失败 |

如果任务被用户取消，前端本地返回 `ABORTED`；任务轮询超时返回 `TIMEOUT`，连续查询失败
达到 10 次返回 `POLL_STALLED`。

## 数据模型

### CanvasWorkflow

后端可把整份 JSON 落库，`nodes` 和 `viewport` 直接存 JSON，不建议在后端拆成表后再
要求前端改字段。

```json
{
  "id": "wf-abc123",
  "title": "橘猫的圣诞夜",
  "nodes": [],
  "groups": [],
  "viewport": {
    "x": 40,
    "y": 0,
    "zoom": 0.6
  },
  "createdAt": "2026-10-17T10:00:00.000Z",
  "updatedAt": "2026-10-17T10:00:00.000Z",
  "coverKey": "asset-xxx"
}
```

### CanvasNode

`type` 是字符串枚举，后端只做透传和边界校验即可：

```text
Text | Image | Video | Audio | Image Editor | Video Editor |
Storyboard Manager | Camera Angle | Local Image Model | Local Video Model
```

节点字段：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` | string | 节点 ID，前端生成 |
| `type` | string | 节点类型 |
| `title` | string | 节点标题 |
| `x` / `y` | number | 未缩放设计坐标 |
| `prompt` | string | 生成提示词 |
| `status` | `idle/loading/success/error` | 前端渲染状态 |
| `text` | string? | 文本节点正文 |
| `model` / `imageModel` / `videoModel` | string? | 模型 key |
| `aspectRatio` | string? | `Auto/1:1/16:9/9:16/4:3/3:4` |
| `resolution` | string? | `1K/2K/4K` 或视频清晰度 |
| `videoDuration` | number? | 视频时长（秒） |
| `parentIds` | string[] | 上游节点 ID |
| `childIds` | string[]? | 前端由 `parentIds` 反推，落库可忽略 |
| `resultUrl` | string? | 结果地址 |
| `resultAspectRatio` | string? | 结果比例，如 `16/9` |
| `errorMessage` | string? | 错误说明 |
| `imageTaskId` / `videoTaskId` | string? | 异步任务 ID |
| `trimStart` / `trimEnd` | number? | 视频裁剪区间 |
| `assetKey` | string? | 素材库引用键 |

### CanvasAsset

```json
{
  "key": "asset-xxx",
  "name": "角色参考图.png",
  "category": "character",
  "type": "image",
  "prompt": "",
  "model": "",
  "createdAt": "2026-10-17T10:00:00.000Z",
  "url": "/api/v1/ai-canvas/assets/asset-xxx/content"
}
```

`category` 取值：

```text
character | scene | object | style | sound | other
```

`type` 取值：

```text
image | video | audio
```

### CanvasChatSession / CanvasChatMessage

```json
{
  "id": "chat-xxx",
  "title": "新对话",
  "createdAt": "2026-10-17T10:00:00.000Z",
  "updatedAt": "2026-10-17T10:00:00.000Z",
  "messageCount": 0
}
```

```json
{
  "id": "msg-xxx",
  "sessionId": "chat-xxx",
  "role": "user",
  "content": "这个镜头改成俯视",
  "createdAt": "2026-10-17T10:00:00.000Z",
  "refs": [
    {
      "nodeId": "node-xxx",
      "type": "Image",
      "title": "原图"
    }
  ]
}
```

## 工作流接口

### GET /workflows

返回当前用户的工作流列表，按 `updatedAt` 倒序。

响应：

```json
[
  {
    "id": "wf-xxx",
    "title": "未命名画布",
    "createdAt": "2026-10-17T10:00:00.000Z",
    "updatedAt": "2026-10-17T10:04:00.000Z",
    "nodeCount": 6,
    "coverKey": "asset-xxx",
    "coverUrl": "/api/v1/ai-canvas/assets/asset-xxx/content"
  }
]
```

### GET /workflows/{id}

返回完整 `CanvasWorkflow`。资源不存在返回 404。

### POST /workflows

前端把新建和覆盖保存统一走这条接口，请求体是完整 `CanvasWorkflow`。后端应：

1. 根据登录用户隔离数据；
2. `id` 已存在时覆盖，未存在时创建；
3. 返回 `{ "id": "wf-xxx" }`。

> 注意：`coverUrl` 是只读派生字段，后端会忽略请求里的 `coverUrl`，封面只认
> `POST /workflows/{id}/cover` 写入的 `coverKey`（见文末 P1-4）。

请求：

```json
{
  "id": "wf-xxx",
  "title": "未命名画布",
  "nodes": [],
  "groups": [],
  "viewport": {
    "x": 40,
    "y": 0,
    "zoom": 0.6
  },
  "updatedAt": "2026-10-17T10:04:00.000Z"
}
```

### DELETE /workflows/{id}

删除当前用户的工作流。成功返回空或 204。

### PATCH /workflows/{id}

重命名：

```json
{
  "title": "新标题"
}
```

### POST /workflows/{id}/cover

设置封面：

```json
{
  "coverKey": "asset-xxx"
}
```

后端校验素材属于当前用户，并可在工作流列表响应里拼出 `coverUrl`。

## 公开示例接口

### GET /public-workflows

无需登录。

```json
[
  {
    "id": "cat-demo",
    "title": "橘猫的圣诞夜",
    "description": "Workflow with 4 Images, 2 Videos",
    "nodeCount": 6,
    "coverUrl": "/workflows/assets/cat-tree.jpg"
  }
]
```

### GET /public-workflows/{id}

返回一份 `CanvasWorkflow`。当前前端在接口不可用时用内置 `cat-demo` 示例兜底。

## 素材库接口

### GET /assets

查询参数：

| 参数 | 说明 |
| --- | --- |
| `category` | 可选，素材分类 |

返回 `CanvasAsset[]`。

### POST /assets

`multipart/form-data`，字段：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `file` | 是 | 图片、视频或音频文件 |
| `category` | 是 | 素材分类 |
| `name` | 否 | 展示名 |
| `prompt` | 否 | 生成提示词 |
| `model` | 否 | 生成模型 |

返回：

```json
{
  "key": "asset-xxx",
  "name": "素材.png",
  "category": "other",
  "type": "image",
  "createdAt": "2026-10-17T10:00:00.000Z",
  "url": "/api/v1/ai-canvas/assets/asset-xxx/content"
}
```

前端限制单文件 200MB。后端仍必须校验大小、MIME、扩展名和用户配额，不能只依赖前端。

> 注意：本机后端实测要求 `file`、`category` 等字段走 `multipart/form-data`，只传查询参数会
> 415。当前 OpenAPI 已按 `multipart/form-data` 发布上传表单。

### DELETE /assets/{key}

删除当前用户的素材。必须先校验所有权，再删除对象存储和元数据。

### GET /assets/{key}/content

可选但推荐。返回图片/视频/音频流，支持 `Range` 请求，适合视频预览。若平台已有
统一的文件流接口，也可以在 `CanvasAsset.url` 中直接返回该地址。

## 图片代理

### GET /image-proxy

需要登录（`Authorization: Bearer <token>`）。把没有 `Access-Control-Allow-Origin`
响应头的上游图片转成同源响应：浏览器直接 `fetch()` 拿不到这类图片的字节，也就没法把
它当成 WebGL 纹理（画布会被跨域图片污染，「调整视角」取景器只能退化成纯角度示意）。

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `url` | 是 | 绝对 `http(s)` 图片地址，调用方需要 `encodeURIComponent` |

响应：位图原字节，`Content-Type` 为对应的 `image/*`（`png` / `jpeg` / `webp` /
`gif` / `bmp` / `avif` / `tiff`），带 `Cache-Control: private, max-age=300` 与
`X-Content-Type-Options: nosniff`。

错误：未登录 401；`url` 缺失、不是绝对 `http(s)` 地址、带账号密码、无法解析、
解析到私网 / 回环 / 链路本地 / 保留地址，或返回的不是位图时，统一 400。

```bash
TOKEN=...
TARGET=https%3A%2F%2Fcanvas.ai1foo.com%2Fworkflows%2Fassets%2Fcat.jpg
curl -s -D- -o /tmp/cat.jpg -H "Authorization: Bearer $TOKEN" \
  "http://localhost:8080/api/v1/ai-canvas/image-proxy?url=$TARGET"
# HTTP/1.1 200 OK
# Content-Type: image/jpeg
```

前端 `readCanvasImageBlob()`（`src/api/aiCanvas.ts`）在直读失败时自动改走这个接口，
`blob:` / `idb:` / `data:` / 同源地址仍然直读，不会多绕一次后端。

> 安全：只代理公网地址。后端先解析域名，只要有一个地址落在私网、回环、链路本地
> （含云元数据 `169.254.169.254`）或保留网段就直接 400，避免这个接口变成 SSRF 跳板。

## 图像生成

### POST /images/generations

`multipart/form-data`：

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `prompt` | 是 | 提示词 |
| `imageModel` | 否 | 图像模型 key |
| `aspectRatio` | 否 | `Auto/1:1/16:9/9:16/4:3/3:4` |
| `resolution` | 否 | `1K/2K/4K` |
| `images` | 否 | 参考图，0~4 张；图生图、多图参考使用 |
| `imageBase64` | 否 | 首帧 / 单图参考的 base64（兼容字段） |
| `referenceUrls` | 否 | 参考图 URL，可重复提交；用于浏览器因 CORS 无法读取的图片 |

`images`、`image`、`imageBase64`、`referenceUrls` 合计最多 4 张。前端优先把可读结果转成
Blob；跨域图片（例如示例工作流里的 `https://canvas.ai1foo.com/workflows/assets/...`）
若浏览器读取失败，则把 URL 放进 `referenceUrls`，由后端通过画布图片解析器下载后再交给
图生图接口。这样参考图不依赖第三方站点的 `Access-Control-Allow-Origin` 响应头。

同步响应：

```json
{
  "url": "/api/v1/files/xxx/content",
  "aspectRatio": "1/1"
}
```

异步响应：

```json
{
  "async": true,
  "taskId": "img-task-xxx",
  "status": "running"
}
```

前端会把异步响应转入 `GET /tasks/{taskId}` 轮询。若上游只返回 `dataUrl`，前端同样
可识别；生产环境建议先落地文件存储，再返回平台 URL，避免把大体积 base64 放进画布
工作流 JSON。

如果画布接口尚未实现且没有参考图，前端会回退到平台已有的
`POST /api/v1/images/generations`。有参考图时不会静默降级成纯文生图，而是明确提示当前
后端缺少画布生成接口，避免用户误以为参考图已经参与生成。

> 实现应注意：这些字段都位于 `multipart/form-data`，OpenAPI 的 requestBody schema 也要
> 按表单字段发布。`imageBase64` 同时接受裸 base64 和
> `data:<mime>;base64,<data>`。

## 视频生成与裁剪

### POST /videos/generations

JSON 请求：

```json
{
  "prompt": "橘猫慢慢地转头看向镜头",
  "videoModel": "doubao-seedance-2-0",
  "aspectRatio": "16:9",
  "resolution": "720p",
  "duration": 5,
  "imageBase64": "data:image/png;base64,...",
  "lastFrameBase64": "data:image/png;base64,...",
  "motionReferenceUrl": "/api/v1/files/xxx/content"
}
```

`imageBase64` 是首帧，`lastFrameBase64` 是尾帧，`motionReferenceUrl` 是动作参考视频。

首尾帧三个字段实际接收四种写法：`data:<mime>;base64,<data>`、裸 base64、平台附件地址
（`/api/v1/files/{id}/content`，含 `?t=` 缓存戳）以及画布素材地址
（`/api/v1/ai-canvas/assets/{key}/content`）。后端会把它们统一落成附件再交给视频模块，
平台附件地址直接复用，不重复占存储。

响应是异步的，与图像生成同一形状：

```json
{"async": true, "taskId": "vt_9f2c1d", "status": "running"}
```

随后轮询 `GET /tasks/{taskId}` 取 `videoUrl`。生成模式由后端按「有尾帧 → 首尾帧、只有首帧 →
图生视频、都没有 → 文生视频」推断，前端不需要传 `mode`。

| 状态码 | 含义 |
| --- | --- |
| 400 | 参数不合法；只给尾帧不给首帧；传了 `motionReferenceUrl`（平台视频链路无动作参考字段） |
| 402 | 账号余额不足 |
| 404 | 视频模型不存在或已下架 |
| 429 | 该账号并发生成的视频任务已达上限 |

`aspectRatio` / `resolution` 传 `Auto` 等于不传，由模型默认值决定。

### POST /videos/trim

`videoDataUrl` 支持两种输入：

- `data:video/mp4;base64,...`：沿用 Base64 解码；
- `http://` 或 `https://` 公网视频地址：后端服务端下载后交给 FFmpeg，适用于浏览器
  因 CORS、401/403 等原因无法读取源文件的情况。

```json
{
  "videoDataUrl": "https://cdn.example.com/input.mp4",
  "startTime": 1.2,
  "endTime": 4.8
}
```

响应：

```json
{
  "videoUrl": "/api/v1/ai-canvas/assets/xxx/content"
}
```

后端对 URL 下载会限制为 200MB、60 秒请求超时，校验 `video/*` Content-Type，拒绝
本机、内网和保留地址，并对重定向逐跳重新校验。前端读取 Blob 失败时，若源地址是
普通 `http(s)` 地址会明确传 URL；`blob:`、`idb:` 等无法交给后端读取时会提示
“源视频无法读取，请重新上传”。

生产环境不建议后端长期接收超大 base64；可新增上传后传 `assetKey` 的协议，但需同步
修改 `src/api/aiCanvas.ts`。

### GET /video-tasks

返回视频任务历史：

```json
{
  "tasks": [
    {
      "taskId": "video-task-xxx",
      "prompt": "橘猫转头",
      "createdAt": "2026-10-17T10:00:00.000Z",
      "videoUrl": "/api/v1/files/xxx/content",
      "model": "doubao-seedance-2-0",
      "status": "succeeded",
      "errorMessage": ""
    }
  ]
}
```

前端把任务展示到「历史记录」，点击后创建视频节点。

## 异步任务

### GET /tasks/{taskId}

行为必须与参考站一致：

- 前端每 5 秒查询一次；
- 最长轮询 25 分钟；
- 连续 10 次查询失败提示「状态查询持续失败」；
- 任务不存在返回 404，前端提示重新生成。

运行中：

```json
{
  "status": "running",
  "progress": 42
}
```

成功：

```json
{
  "status": "succeeded",
  "url": "/api/v1/files/xxx/content",
  "videoUrl": "/api/v1/files/xxx/content"
}
```

失败：

```json
{
  "status": "failed",
  "error": "provider timeout"
}
```

后端应保证任务归属当前用户，不能只凭 taskId 返回他人结果。

## 提示词接口

### POST /prompt/optimize

```json
{
  "prompt": "一只猫"
}
```

```json
{
  "optimizedPrompt": "一只橘猫坐在窗边，午后逆光，写实摄影，..."
}
```

接口缺失时前端会回退平台对话模型。

### POST /prompt/describe-image

```json
{
  "imageUrl": "/api/v1/files/xxx/content",
  "prompt": "描述画面并给出可复用提示词"
}
```

```json
{
  "description": "画面是一只橘猫坐在..."
}
```

接口缺失时前端会回退平台对话模型的多模态能力。

## 灵感画板

### GET /chat/sessions

返回 `CanvasChatSession[]`。

### POST /chat/sessions

创建会话，返回完整 `CanvasChatSession`。

### GET /chat/sessions/{id}

返回 `CanvasChatMessage[]`，也兼容：

```json
{
  "messages": []
}
```

### DELETE /chat/sessions/{id}

删除当前用户的会话和消息。

### POST /chat

```json
{
  "sessionId": "chat-xxx",
  "message": "这个镜头改成俯视",
  "media": [
    {
      "type": "Image",
      "url": "/api/v1/files/xxx/content"
    }
  ]
}
```

当前前端等待 JSON 响应：

```json
{
  "response": "可以，把提示词改成...",
  "topic": "俯视镜头"
}
```

如果后端需要 SSE 流式响应，需要同步调整 `sendCanvasChatMessage`，当前适配层只在
平台对话模型兜底时使用流式回调。

## 分镜生成器

### POST /storyboard/brainstorm-story

```json
{
  "characterDescriptions": [
    {
      "name": "主角",
      "description": "一位..."
    }
  ],
  "referenceImages": []
}
```

```json
{
  "story": "完整故事梗概"
}
```

### POST /storyboard/optimize-story

```json
{
  "story": "故事梗概",
  "characterNames": ["主角"]
}
```

```json
{
  "story": "润色后的故事"
}
```

### POST /storyboard/generate-scripts

```json
{
  "story": "故事梗概",
  "characterDescriptions": [],
  "sceneCount": 4,
  "referenceImages": []
}
```

```json
{
  "scripts": [
    {
      "sceneNumber": 1,
      "description": "开场全景",
      "cameraAngle": "俯视 45°",
      "mood": "温暖",
      "prompt": "用于生成第一帧的提示词"
    }
  ],
  "styleAnchor": "统一视觉风格描述",
  "characterDNA": {}
}
```

### POST /storyboard/generate-composite

```json
{
  "scripts": [],
  "styleAnchor": "统一视觉风格描述",
  "characterDNA": {},
  "sceneCount": 4,
  "referenceImages": []
}
```

```json
{
  "imageUrl": "/api/v1/files/xxx/content"
}
```

## 本地模型

### GET /local-models

```json
[
  {
    "id": "local-sd-xl",
    "name": "Stable Diffusion XL",
    "type": "image",
    "description": "本地部署"
  },
  {
    "id": "local-wan-video",
    "name": "Wan Video",
    "type": "video"
  }
]
```

### POST /local-models/generate

```json
{
  "model": "local-sd-xl",
  "prompt": "一只橘猫",
  "aspectRatio": "1:1",
  "resolution": "1K"
}
```

同步/异步响应同图像生成。该能力无本地兜底，目录为空时页面会提示先在后端配置。

## 模型目录兼容

图像节点的模型下拉优先使用平台已有
`GET /api/v1/models?modelType=IMAGE`，失败时才使用前端兜底列表。视频节点当前主要
使用兜底列表，建议后端后续提供画布专用视频模型目录，或在 `GET /models` 中补齐
视频模型类型。

## 画布交互（无后端依赖）

以下能力全部在前端完成，只需要工作流本身能落库，不需要新增接口：

| 交互 | 行为 | 落库方式 |
| --- | --- | --- |
| 媒体节点 | 图片 / 视频铺满整个节点画幅，按住画幅任意位置拖动节点 | 拖动结束后 `PATCH /workflows/{id}` 或保存时提交节点坐标 |
| 节点浮窗 | 未选中时只显示媒体；点击选中后浮窗展开参数、生成、结果操作 | 无 |
| 连线 | 从节点右侧输出锚点按下拖到目标节点上松手即建立连线；锚点取节点实测宽高，曲线首尾与锚点圆点重合 | `parentIds` 随节点一起保存 |
| 右键拖拽切割 | 右键在画布空白或媒体上按下拖拽，白色锥形刀光压住连线（连线高亮）；松手时**刀光仍压在上面**的连线才断开，中途扫过后移开的不算 | 断开的是子节点的 `parentIds`，随工作流保存 |
| 调整视角节点 | 选中后浮窗是 Three.js 取景器（不展示提示词框）：画板优先用**当前节点图片**，为空时回落到最近的上游图片；图片几何中心固定在世界坐标 `(0,0,0)`，地面、网格和朝向箭头随图片底边下移；节点未选模型时继承上游模型，即使该模型不在当前模型目录里也保留并用于生成 | 机位描述写回 `node.prompt`，`imageModel` 为空即表示跟随上游 |

切割效果参考开源项目 [project-graph](https://github.com/graphif/project-graph)：
拖拽中实时绘制锥形刀光（几何为「起点 + 两个肩点 + 刀尖」的多边形，刀尖指向指针），
拖拽过程只做几何命中判断、把当前压住的连线高亮，不改数据；松开右键时才按「松手这一刻
刀光轴线压住的连线」执行断开，随后光刃从起点向刀尖收敛淡出、在断开处炸开白色火花。
判定用的就是画出来的那条轴线（起点 → 刀尖）加 12px 容差，和视觉一致；整个过程不改动任何接口。

## 前端本地兜底矩阵

| 能力 | 后端缺失时的行为 |
| --- | --- |
| 工作流 CRUD | 写入 `localStorage`，键名 `twitcanva_workflows__{sanitized-uid}` |
| 素材上传 / 列表 / 删除 | 写入浏览器 IndexedDB `twitcanva_assets/assets` |
| 跨域图片代理 | 不可用时取景器读不到上游图片，退化为纯角度示意；已连线的生成仍会把图片地址放进 `referenceUrls` |
| 公开示例 | 使用内置 `cat-demo` / `beauty-demo` 目录 |
| 图像生成 | 无参考图时回退平台文生图；有参考图时明确报错，不静默忽略 |
| 视频生成 | 不降级：接口未就绪时节点报「接口未就绪」，不做本地模拟 |
| 视频裁剪 | 不可用 |
| 任务轮询 | 不可用 |
| 提示词优化 / 图像描述 | 回退平台对话模型 |
| 灵感画板 | 会话和消息写入 `localStorage`，回复走平台对话模型 |
| 分镜生成 | 脚本/合成接口不可用 |
| 本地模型 | 目录为空，禁止调用 |

## 后端实现建议

最小可用后端建议先实现以下接口：

1. `GET/POST/DELETE/PATCH /workflows` 和 `POST /workflows/{id}/cover`；
2. `GET/POST/DELETE /assets` 和素材文件流；
3. `POST /images/generations`、`POST /videos/generations`、`POST /videos/trim`；
4. `GET /tasks/{taskId}` 和 `GET /video-tasks`；
5. `POST /prompt/optimize`、`POST /prompt/describe-image`。
6. `GET /image-proxy`（「调整视角」取景器读跨域图片用，必须带 SSRF 校验）。

数据隔离要求：

- 所有工作流、素材、聊天、任务查询都必须由登录用户过滤；
- `uid`、`taskId`、`assetKey` 都不能作为授权依据；
- 删除素材前确认没有其他用户引用；
- 生成结果若来自外部上游，应下载到平台存储后再返回长期 URL；
- 积分扣减应放在后端生成任务创建处，并支持失败退款 / 幂等重试。

## 实测后端问题清单（待修）

> 以下问题是在本机后端 `http://localhost:8080` 按上面的契约逐条实测后发现的偏差。
> 这一节记录的是**后端需要修的问题**，不是前端要适配的新契约；修好后本节可以删掉。
> 复现命令都用 `curl`，不含任何登录态（正是问题之一）。

### 已修复：连线存在但生成没有参考上游图片

现象：示例工作流中 `cat-hat` 通过连线接入上游 `cat-src`，页面点击生成后结果仍然是纯文生图，
上游图片没有参与生成。

根因：示例图片位于 `https://canvas.ai1foo.com/workflows/assets/...`，浏览器
`fetch()` 读取时被 CORS 拦截。旧逻辑读取失败后静默返回 `null`，前端最终提交
`images: []`，后端只能按纯文本提示词生成。

修复：前端把无法读取的跨域图片地址放进 multipart 的 `referenceUrls` 字段；后端通过
`AiCanvasImageResolver` 在服务端下载该地址，再和 Blob、base64 参考图一起交给图生图模型。
有参考图时不再静默降级为纯文生图。`referenceUrls` 可重复提交，与其他参考图合计最多 4 张。

已验证：浏览器拦截 `POST /images/generations` 请求时，payload 包含
`referenceUrls=https://canvas.ai1foo.com/workflows/assets/cat.jpg`，后端测试覆盖服务端下载
和 OpenAPI 字段发布。

### 已修复：取景器读不到上游图片（新增 `GET /image-proxy`）

现象：「调整视角」节点已经和上游图片连线，浮窗取景器仍提示「未取到上游图片，仅按角度
示意」，上游模型也没被带上。

根因有两个：

1. 取景器要用图片字节当 WebGL 纹理，而示例图片
   `https://canvas.ai1foo.com/workflows/assets/cat.jpg` 没有
   `Access-Control-Allow-Origin`，浏览器 `fetch()` 直接被 CORS 拦掉（`curl` 看到的是 200）。
2. 节点浮窗里的取景器只看**上游**节点的 `resultUrl`，节点自己被上传 / 生成出来的图片
   反而被忽略；模型下拉也只读 `node.imageModel`，不会继承上游。

修复：新增 `GET /api/v1/ai-canvas/image-proxy?url=` 由后端同源转发图片字节（见
「图片代理」一节，含私网 / 回环 / 保留地址拦截）；前端 `readCanvasImageBlob()` 在直读
失败时改走它。同时取景器画板改成「当前节点图片优先，为空回落最近上游图片」，生成参考图
与模型都按同一口径取值（`effectiveImageModel`），浮窗不再展示提示词框。若上游模型已不在
当前模型目录中，下拉框仍显示「上游模型名（上游）」，生成请求继续携带上游的模型 key，
不会再静默回落到目录第一项。

已验证：`AiCanvasControllerTest#imageProxyStreamsCrossOriginImagesForAuthenticatedUsers`
覆盖登录鉴权、字节与 `Content-Type`；`AiCanvasPublicUrlGuardTest` 覆盖协议、凭据、
私网 / 回环 / 元数据地址与解析失败的拒绝路径。

### P0-1 除公开示例外，画布接口完全没有鉴权

期望：只有 `GET /public-workflows` 和 `GET /public-workflows/{id}` 允许匿名，其余接口
都必须按 `Authorization: Bearer <token>` 解析登录用户。实测所有接口在**不带任何凭据**
时都能正常读写：

```bash
B=http://localhost:8080/api/v1/ai-canvas
curl -s -o /dev/null -w '%{http_code}\n' $B/workflows          # 200
curl -s -o /dev/null -w '%{http_code}\n' $B/assets             # 200
curl -s -o /dev/null -w '%{http_code}\n' $B/chat/sessions      # 200
curl -s -o /dev/null -w '%{http_code}\n' $B/video-tasks        # 200
curl -s -o /dev/null -w '%{http_code}\n' $B/local-models       # 200
# 写入同样匿名可做
curl -s -X POST $B/workflows -H 'Content-Type: application/json' \
  -d '{"title":"anon-probe","nodes":[],"groups":[],"viewport":{"x":0,"y":0,"zoom":1}}'  # 200
curl -s -o /dev/null -w '%{http_code}\n' -X DELETE $B/workflows/<返回的 id>            # 204
# 素材上传、图像生成、提示词优化、分镜生成匿名同样成功
curl -s -X POST $B/images/generations -F 'prompt=red dot' -F 'aspectRatio=1:1'          # 200
curl -s -X POST $B/prompt/optimize -H 'Content-Type: application/json' \
  -d '{"prompt":"a cat"}'                                                                # 200
```

危害：任何人都能列出、覆盖、删除**别的用户**的工作流和素材，还能直接白嫖生成额度
（匿名 `POST /images/generations` 会真实调用上游模型）。这是当前最关键的一处缺陷。

要求：给除 `/public-workflows*` 之外的每个画布 handler 加登录校验，并把用户 id 从
token 里取，禁止沿用请求体或查询参数里的 `uid`；未登录返回 401，跨用户访问返回 404
（不要用 403，避免暴露资源是否存在）。

### P0-2（已修复）OpenAPI 把表单字段声明成了查询参数

历史上两个接口在 Knife4j / `/v3/api-docs` 里的声明和实现不一致，照文档接入会失败：

| 接口 | OpenAPI 声明 | 实际实现 |
| --- | --- | --- |
| `POST /images/generations` | `prompt`、`imageModel`、`aspectRatio`、`resolution`、`imageBase64` 都是 `in: query`；`requestBody` 只列了 `images` / `image` 两个二进制字段 | `multipart/form-data` 表单字段，`prompt` 等必须放在表单里 |
| `POST /assets` | `category`、`name`、`prompt`、`model` 都是 `in: query`，没有 `requestBody` | `multipart/form-data`，和 `file` 一起提交 |

实测只按 OpenAPI 传查询参数时直接 415：

```bash
curl -s -o - -w '\n%{http_code}\n' -X POST \
  "$B/images/generations?prompt=test&aspectRatio=1:1"
# {"status":415,"error":"Unsupported Media Type",...}
curl -s -o - -w '\n%{http_code}\n' -X POST "$B/assets?category=other"
# {"status":415,"error":"Unsupported Media Type",...}
```

当前状态：已改为 `requestBody: multipart/form-data` 的 schema 字段，`images` /
`image` / `imageBase64` / `referenceUrls` 均按表单字段发布。前端
`src/api/aiCanvas.ts` 使用 `FormData` 追加这些字段。

### P1-1（已修复）`imageBase64` 只接受裸 base64，前端传的是 data URI

实测同一个 1×1 PNG：

```bash
curl -s -X POST $B/images/generations -F 'prompt=x' -F "imageBase64=$RAW"        # 200
curl -s -X POST $B/images/generations -F 'prompt=x' \
  -F "imageBase64=data:image/png;base64,$RAW"
# 400 {"status":400,"error":"Bad Request","message":"Image base64 is invalid",...}
```

前端 `blobToDataUrl()`（`AiCanvasView.vue`）用 `FileReader.readAsDataURL` 产出
`data:image/png;base64,...`，然后原样放进 `imageBase64`（视频节点首帧走的就是这条路）。
两边对不上，接上视频生成后会立刻 400。

当前状态：后端已接受裸 base64 和可选 `data:<mime>;base64,` 前缀，并按前缀推断 MIME。

### P1-2 错误响应体不是文档里的 `{code, msg, title}`

实测失败响应是 Spring 默认结构，没有 `code` / `msg` / `title`：

```json
{
  "timestamp": "2026-10-17T04:38:16.645717800Z",
  "status": 400,
  "error": "Bad Request",
  "message": "Unsupported AI Canvas asset extension: txt",
  "path": "/api/v1/ai-canvas/assets",
  "details": {}
}
```

前端 `canvasFetch` 读的是 `body.msg || body.error || body.title`，命中的是泛化的
`"Bad Request"`，真正有用的 `message` 被丢掉，用户只能看到「请求失败（HTTP 400）」。

要求：统一异常处理，按文档返回 `{code, msg, title}`（`code` 用 4005/4006/4007 这类业务码），
或者至少把 `message` 放进 `msg` 字段。另外 404 目前被前端当成「接口未就绪」走本地兜底
（`UNAVAILABLE_STATUS` 含 404），如果希望「资源不存在」被识别成 `NOT_FOUND`，需要后端
在 404 上带一个前端能识别的业务码。

### P1-3 响应元信息不全（content-type、required、enum、时间戳）

- 实测 30 个画布 operation 里 27 个响应 `content` 只有 `*/*`。素材流
  `GET /assets/{key}/content` 实际返回 `Content-Type: image/png` + `Accept-Ranges: bytes`，
  但文档里没体现。建议逐接口写清 `application/json`，素材流写 `image/*` 并声明 `Range`。
- 响应 DTO（`AiCanvasWorkflow`、`AiCanvasAsset`、`AiCanvasGenerationResult`、
  `AiCanvasTask`、`AiCanvasWorkflowSummary`、`AiCanvasChatSession`）的 schema 都**没有
  `required`**，`id` / `key` / `url` 这些前端强依赖的字段在文档里全是可选。
- `AiCanvasGenerationResult.status`、`AiCanvasTask.status`、`AiCanvasVideoTask.status`
  都是裸 `string`，没有 `enum`。前端只认 `running | succeeded | failed`，请补 enum。
- 时间戳不统一：工作流 / 素材 / 公开示例是**本地时间且无时区**
  （`2026-10-17T12:37:39.244484`），任务接口是 UTC（`...Z`），而
  `POST /chat/sessions` 的 `createdAt` / `updatedAt` 直接返回 `null`。建议全站统一
  ISO-8601 带时区的 UTC 字符串，并补上聊天会话的两个时间戳。
- `POST /assets` 的 200 响应不含 `createdAt`（只有 `GET /assets` 列表里有）；字段可空性
  请在文档里写清，避免前端按同一份 DTO 解析。

### P1-4 其他实测偏差

- `POST /workflows` 会忽略请求体里的 `coverUrl`，封面只认 `coverKey`（与文档一致，但要在
  文档里明确写「`coverUrl` 只读，前端不要回传」）。实测传 `coverUrl` 后
  `GET /workflows/{id}` 的 `coverKey` / `coverUrl` 仍为空。
- `POST /videos/generations` → 503 `Video generation provider is not configured`；
  `POST /videos/trim` → 503 `FFmpeg is not available; configure app.ai-canvas.ffmpeg-command`。
  属于部署配置缺失，前端会按兜底矩阵提示「接口未就绪」，但上线前必须补齐并在部署文档注明。
- `GET /local-models` 返回 `[]`，本地模型节点因此全部置灰，符合兜底预期。
- `POST /workflows` 只返回 `{"id": "..."}`（与文档一致），前端保存后仍需再 `GET` 一次才能
  拿到完整对象；如果后续希望省一次请求，可以返回完整 `CanvasWorkflow`，但要同步改前端。
