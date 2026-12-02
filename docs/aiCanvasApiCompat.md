# AI 画布子站（TwitCanva）接口对接与兼容说明

本位文档针对 `/canvas`（新版 AI 画布子站）的前后端接口对接，是一份「实现核对 +
兼容性差集」记录。接口以本机在线文档为准：

- Swagger UI：`http://localhost:8080/doc.html`
- OpenAPI JSON：`http://localhost:8080/v3/api-docs`
- 统一前缀：`/api/v1/ai-canvas`

> 注意：`docs/aiCanvasApi.md` 描述的是**旧版**画布页（`/canvas/old`，
> `src/api/aiCanvas.ts`）的接口约定，其中包含大量「后端未实现时前端兜底」的假设。
> 新版子站已全部改为直连上述真实接口，本文档与旧文档冲突时以本文档为准。

> 后端侧的逐条核对与修复记录见 `D:\hub\backend-service\docs\ai-canvas-compat-issues.md`
> （文档日期 2026-10-19）。本文档第 4 节已按该清单同步：后端修复项标记为「已解决」，
> 前端待改项已在本仓库完成。

---

## 1. 运行与鉴权

| 项目 | 说明 |
| --- | --- |
| 子站源码 | `twitcanva/`（Vite + React），构建产物 `public/twitcanva/` |
| 页面容器 | `src/views/ai-canvas/TwitCanvaView.vue`，以 iframe 加载 `/twitcanva/index.html` |
| 路由 | `/canvas`（新版）、`/canvas/old`（旧版，`meta.old = true`） |
| 接口前缀 | `twitcanva/src/services/apiClient.ts` 常量 `CANVAS_API = '/api/v1/ai-canvas'`，`canvasUrl()` 自动补全 |
| 鉴权 | `Authorization: Bearer <token>`，token 读取同源 iframe 的 `localStorage['boundary_chat_token']` |
| 上次打开的工作流 | `localStorage['twitcanva_current_workflow:{JWT sub}']`，只存工作流 ID；节点数据仍在后端（见 4.8） |
| 开发代理 | 前台 Vite `server.port = 5174`，`/api` 与 `/uploads` 代理到 `VITE_PROXY_TARGET`（默认 `http://localhost:8080`） |
| 受保护媒体 | `<img>/<video>` 无法带请求头；`apiClient.ts` 用 `installAuthedMediaObserver()` 把 `/api/**` 地址换成带 Bearer 的 blob URL |

除 `GET /public-workflows`、`GET /public-workflows/{id}` 外，画布接口均要求登录态。

因为接口全部依赖登录态，`/canvas` 与 `/canvas/old` 在 `src/router/routes.ts` 中已
**移除 `meta.public`**，改由路由守卫统一保护。否则未登录时页面能直接打开，但
iframe 内既拿不到 `boundary_chat_token`，也无法向 `/api/v1/ai-canvas/**` 发请求，
表现为静默空白。未登录访问 `/canvas` 现在会跳转 `/login?redirect=/canvas`。

---

## 2. 已对接接口清单

下表是前端**实际调用**的接口与对应代码位置，均已按在线文档核对。

| 能力 | 方法 / 路径（前缀省略） | 前端调用点 | 状态 |
| --- | --- | --- | --- |
| 素材列表 | `GET /assets` | `apiClient.listCanvasAssets()` | 一致 |
| 上传素材 | `POST /assets`（multipart） | `apiClient.uploadCanvasAsset()` | 一致 |
| 删除素材 | `DELETE /assets/{key}` | `apiClient.deleteCanvasAsset()` | 一致 |
| 读取素材内容 | `GET /assets/{key}/content` | `apiClient` 受保护媒体观察器 | 一致 |
| 图像生成 | `POST /images/generations`（multipart） | `services/generationService.generateImage()` | 一致 |
| 视频生成 | `POST /videos/generations`（JSON） | `services/generationService.generateVideo()` | 一致（依赖后端供应商配置） |
| 视频裁剪 | `POST /videos/trim` | `hooks/useVideoEditor.ts` | 一致 |
| 提示词优化 | `POST /prompt/optimize` | `modals/StoryboardVideoModal.tsx` | 一致 |
| 图片描述 | `POST /prompt/describe-image` | `modals/StoryboardVideoModal.tsx` | 一致 |
| 本地模型列表 | `GET /local-models` | `services/localModelService.getLocalModels()` | 一致 |
| 本地模型生成 | `POST /local-models/generate` | `services/localModelService.generateWithLocalModel()` | 一致 |
| 分镜脚本 | `POST /storyboard/generate-scripts` | `hooks/useStoryboardGenerator.ts` | 基本一致（见 4.1） |
| 故事构思 | `POST /storyboard/brainstorm-story` | `hooks/useStoryboardGenerator.ts` | 一致 |
| 故事优化 | `POST /storyboard/optimize-story` | `hooks/useStoryboardGenerator.ts` | 一致 |
| 合成故事板 | `POST /storyboard/generate-composite` | `hooks/useStoryboardGenerator.ts` | 一致 |
| 灵感画板发消息 | `POST /chat` | `hooks/useChatAgent.ts` | 一致 |
| 会话列表 | `GET /chat/sessions` | `hooks/useChatAgent.ts` | 一致 |
| 创建会话 | `POST /chat/sessions` | `hooks/useChatAgent.ts` | 一致 |
| 读取会话 | `GET /chat/sessions/{id}` | `hooks/useChatAgent.ts` | 一致 |
| 删除会话 | `DELETE /chat/sessions/{id}` | `hooks/useChatAgent.ts` | 一致 |
| 我的画布列表 | `GET /workflows` | `components/WorkflowPanel.tsx` | 一致 |
| 保存画布 | `POST /workflows` | `hooks/useWorkflow.ts` | 一致 |
| 读取画布 | `GET /workflows/{id}` | `hooks/useWorkflow.ts` | 一致 |
| 删除画布 | `DELETE /workflows/{id}` | `components/WorkflowPanel.tsx` | 一致 |
| 公开画布列表 | `GET /public-workflows` | `components/WorkflowPanel.tsx` | 一致 |
| 公开画布详情 | `GET /public-workflows/{id}` | `hooks/useWorkflow.ts` | 一致 |
| 设置封面 | `POST /workflows/{id}/cover` | `components/WorkflowPanel.tsx` | 一致 |
| 模型目录 | `GET /api/v1/models?type=IMAGE\|VIDEO`（平台接口，非画布前缀） | `services/modelCatalogService.ts` + `hooks/useCanvasModelCatalog.ts` | 一致（见 4.7） |

### 后端提供但前端暂未使用

| 方法 / 路径 | 说明 |
| --- | --- |
| `GET /tasks/{taskId}` | 生成任务查询（含 `progress`），前端**已用于异步视频任务轮询**（见 4.3） |
| `GET /video-tasks` | 视频生成历史，前端未使用 |
| `GET /image-proxy?url=` | 跨域图片代理，前端未使用（受保护图片走 blob 方案） |
| `PATCH /workflows/{id}` | 重命名画布，前端保存走 `POST /workflows` 覆盖，未单独调用 |

---

## 3. 关键数据结构

### 3.1 通用生成响应 `AiCanvasGenerationResult`

```json
{
  "async": false,
  "taskId": "…",
  "status": "running | succeeded | failed",
  "url": "…",
  "aspectRatio": "16:9",
  "videoUrl": "…"
}
```

前端取值约定：图片读 `url`，视频读 `videoUrl || url`。**没有** TwitCanva 旧版的
`resultUrl` 字段。

### 3.2 素材 `AiCanvasAsset`

```json
{
  "key": "…",
  "name": "…",
  "category": "character | scene | object | style | sound | other",
  "type": "image | video | audio",
  "prompt": "…",
  "model": "…",
  "mimeType": "image/png",
  "sizeBytes": 12345,
  "createdAt": "2026-01-01T00:00:00Z",
  "url": "/api/v1/ai-canvas/assets/{key}/content"
}
```

素材的主键是 `key`，不是旧版的 `id`。前端在列表渲染处映射为 `{ id: asset.key }`，
设置封面时传 `coverKey = asset.key`。

### 3.3 分类枚举映射

后端只接受 `character | scene | object | style | sound | other`，非法值返回
400（`category must be character, scene, object, style, sound or other`）。前端展示层
用中文标签，上传时经 `toApiCategory()` 映射、读取时经 `fromApiCategory()` 反转：

| 前端展示 | 后端枚举 |
| --- | --- |
| 角色 | `character` |
| 场景 | `scene` |
| 道具 / 物品 | `object` |
| 风格 | `style` |
| 音效 | `sound` |
| 其他 | `other` |

### 3.4 画布保存 `AiCanvasWorkflowSaveRequest`

后端必填：`title`、`nodes`、`groups`、`viewport`；可选 `id`、`description`、`coverKey`。
前端 `useWorkflow.handleSaveWorkflow()` 发送 `{ id, title, nodes, groups, viewport }`，
字段名与必填项一致。

---

## 4. 接口不兼容 / 差异清单（重点）

以下按影响程度排列。P0 = 会导致功能不可用，P1 = 字段不一致但有兜底，P2 = 建议优化。
状态与后端 `docs/ai-canvas-compat-issues.md` 对齐，标注 `[已解决]` 的条目均已落地。

### 4.1 [P1] 分镜脚本缺少 `cameraMovement` / `lighting` — 已解决（后端）

- 后端 `AiCanvasScript` 已补齐 `cameraMovement`、`lighting`，模型未返回时回退空字符串。
- 前端 `SceneScript`（`hooks/useStoryboardGenerator.ts`）本就声明了可选字段，
  `data.scripts` 整体透传到 state，`StoryboardVideoModal` 在拼接视频提示词时使用，
  后端补齐后自动生效，前端无需改动。

### 4.2 [P1] 视频生成 503 的中文提示显示不出来 — 已解决（前后端）

- 后端：`POST /videos/generations` 未配置视频供应商时返回 `503`，错误体 `ApiError`
  `message` / `msg` 为中文文案「视频生成服务未配置：后端尚未接入视频生成供应商…」。
- 前端：`apiClient.ts` 的 `toApiError()` 取值顺序原为 `error || message`，
  `error` 恒命中（`Service Unavailable`），把中文描述吃掉了。
- 已修复：改为 `message || msg || error || statusText`，业务描述优先。
  画布上现在显示后端的中文提示。

### 4.3 [P1] 异步视频任务缺少轮询 — 已解决（前端）

- 后端响应 `AiCanvasGenerationResult` 带 `async`、`taskId`、`status`，
  并提供 `GET /tasks/{taskId}` 查询进度。
- 已修复：`generationService.ts` 的 `generateVideo()` 在 `async=true` 或
  `status=running` 且存在 `taskId` 时轮询 `GET /tasks/{taskId}`（间隔 3s、
  上限 10min）：`succeeded` 取 `videoUrl || url` 返回；`failed` 抛出任务 `error`；
  超时抛「视频生成超时，请稍后在「视频历史」中查看结果」。
- 说明：后端当前无视频供应商适配器，该分支暂不会被触发，属「先修契约、等供应商接入」。

### 4.4 [P2] `aspectRatio: "Auto"` 直传后端 — 已解决（后端，原文档描述过时）

- 前端在用户未选择比例时发送字符串 `"Auto"`。
- 后端已在 `AiCanvasGenerationService.imageSize()` 与 `normalizedAspectRatio()`
  识别并忽略 `Auto`（返回 `null`，交由上游默认比例），非法值返回 400。
- 结论：无需前端改动。

### 4.5 [P2] 裁剪接口只接受 base64 / 公网地址

- `AiCanvasVideoTrimRequest.videoDataUrl` 只接受 base64 Data URL 或公网 `http(s)` 地址。
- 画布里的视频是受保护地址（`/api/v1/ai-canvas/assets/{key}/content`）。
- 前端已在 `useVideoEditor` 中用 `resolveVideoDataSource()` 先取字节再转 Data URL，
  属于已适配的差异，记录在案以免后续回退。

### 4.6 [P2] 灵感画板消息约束

- 后端 `AiCanvasChatRequest` 必填 `message`、`sessionId`（`message` 为 `NotBlank`）。
- 前端在只发送图片时会补一句默认文案「请分析这张图片」；
  发送前用 `POST /chat/sessions` 确保已有 `sessionId`。
- `media` 目前仅识别图片：前端固定发 `[{ "type": "Image", "url": "…" }]`。

### 4.7 [P0] 模型下拉曾使用前端硬编码列表 — 已解决（前端）

- 问题：`NodeControls.tsx`、图片编辑器、分镜弹窗各自维护了一份写死的图片模型表
  （`gpt-image-1.5` / `gemini-pro` / `kling-*`），与后端真实模型目录不一致。
  用户展开下拉看到的是旧模型，选择后生成的 `imageModel` 也不是后端可用的 `modelKey`。
- 后端接口：`GET /api/v1/models?type=IMAGE|VIDEO`（平台接口，不带 `/ai-canvas` 前缀，
  需要 Bearer）。响应形如：

  ```json
  {
    "groups": [],
    "models": [
      {
        "modelKey": "gpt-image-2",
        "modelName": "GPT Image 2",
        "modelType": "IMAGE",
        "company": "OpenAI",
        "groupKey": null,
        "iconUrl": null,
        "description": null,
        "tags": [],
        "free": false,
        "consumePoints": 0
      }
    ],
    "totalModels": 8
  }
  ```

- 已修复：
  - 新增 `services/modelCatalogService.ts`：并行拉取 `type=IMAGE` 与 `type=VIDEO`，
    把 `modelKey` / `modelName` / `company` 映射为画布模型结构，按 `company` 或
    `modelKey` 归一化厂商（openai / google / kling / hailuo / other），带 Promise 级缓存。
  - 新增 `hooks/useCanvasModelCatalog.ts`：先渲染兜底目录，拿到后端目录后替换。
  - `NodeControls.tsx`、`ImageEditorModal` / `PromptBar`、分镜生成默认值全部改为读该目录，
    下拉按后端返回的厂商动态分组。
- 当前实测：`type=IMAGE` 返回 8 条真实模型
  （`gpt-image-2`、`gpt-image-2.5`、`gpt-image-2-4K`、`gpt-image-2.5-flare`、
  `gpt-image-2.5-sunburst`、`gpt-image-2-adobe`、`gpt-image-2-cc`、`gpt-image-2-tst`）。
- 已知差异：`type=VIDEO` 当前返回 `models: []`，前端保留内置 Veo / Kling / Hailuo
  兜底列表，避免视频下拉为空；后端接入视频模型目录后会自动改用接口数据。
- 图片比例约束：后端 `AiCanvasGenerationService.imageSize()` 仅接受
  `Auto / 1:1 / 16:9 / 9:16 / 4:3 / 3:4`，其余值返回 400。
  前端图片模型比例选项已按此收敛（`SUPPORTED_IMAGE_ASPECT_RATIOS`），
  分辨率支持 `Auto / 1K / 2K / 4K`。

### 4.8 [P1] 重开画布丢失上次工作流、已生成图片变回「生成中」 — 已解决（前端）

**现象**（两个独立缺陷，用户侧表现为一条）

- 每次打开 `/canvas` 都回到空画布，要看上次的画只能去「我的工作流」里手动再点一次；
- 上次在「生成中」时保存过的节点，下次打开仍然是 `loading`：
  有结果图的显示「正在重新生成…」，没有结果的显示「生成中…」并永远转圈。

**根因**

| 缺陷 | 原因 |
| --- | --- |
| 记不住上次工作流 | `useWorkflow` 的 `workflowId` 只存在 React state，刷新即丢，页面没有自动加载逻辑 |
| 残留 `loading` | 后端按前端提交的原样存取节点状态，重开时不做校正；生成中保存的快照会一直停在 `loading` |
| `loading` 覆盖终态 | 自动保存 60s 一次且不串行：生成开始时写入的 `loading` 快照可能晚于生成完成的 `success` 快照落库，刷新后读到的反而是 `loading` |

**修复**（纯前端，不需要后端新增接口）

- 按登录用户隔离的本地记录：`localStorage['twitcanva_current_workflow:{sub}']`，
  `sub` 取 JWT 的 `sub`（解码失败回退 `anonymous`）。登录态不同不会互相串画布。
- 保存成功、加载成功、新建画布三处都会同步该键；`GET /workflows/{id}` 返回 404 时
  清除失效 ID（别人删掉的画布不会让页面一直 404）。
- `App.tsx` 首次挂载后按该键自动 `handleLoadWorkflow(id)`，恢复 `nodes`、`groups`、`viewport`。
- `normalizeLoadedWorkflowNodes()` 校正残留状态：
  `loading` 且有 `resultUrl` → `success`（图已生成好，不再显示「正在重新生成」）；
  `loading` 且无结果 → `error` +「上次生成未完成，请重新生成。」。
- `handleSaveWorkflow()` 用队列（`saveChainRef`）串行化保存，自动保存延迟 60s → 1.5s，
  保存期间产生的新变更会排队补存一次，避免旧快照覆盖新状态。

**后端影响：无。** 工作流数据仍然全部存在后端 `workflows` 表，本地只记「上次打开的 ID」，
所以换浏览器或清缓存只是回到空画布，不会造成两端数据不一致。

**可选后续**：如果后端愿意提供按登录用户返回最近一条画布的接口（例如
`GET /workflows/current`），前端可以直接切换，本地键保留作兜底。

### 4.9 [P1] 图生图回传带 `?t=` 缓存戳的平台地址被后端拒绝 — 已解决（前后端）

**现象**：对已有结果图的节点再次执行「图片生成图片」，生成失败，节点报
`Generated image URL must use http or https, got: null`（HTTP 502）。

**根因**

| 环节 | 原因 |
| --- | --- |
| 前端 | 生成成功后给 `resultUrl` 追加 `?t=<时间戳>` 缓存戳（本意是让 `<img>` 刷新）。图生图时这个带查询串的父节点地址被作为参考图回传 |
| 后端 | `AiCanvasImageResolver` 用 `content/?$` 结尾的正则匹配平台地址，`?t=...` 让匹配失败，于是被当成外部直链交给 `ImageUrlDownloader` |
| 结果 | 相对路径没有 scheme，下载器抛 `Generated image URL must use http or https, got: null`，向上冒泡成 502 |

**修复**

- 后端 `AiCanvasImageResolver` 的 `PLATFORM_FILE_URL` / `CANVAS_ASSET_URL` 允许尾部查询串 / 片段
  （`(?:[?#].*)?$`），带缓存戳同样按平台文件 / 画布素材读回。
- 前端 `generationService.ts` 新增 `toBackendReferenceUrl()`：图生图参考图、视频首帧 / 末帧 /
  运动参考在回传前统一剥离 `?t=`（相对地址保持相对）。

**接口契约**：`referenceUrls`（及视频的 `imageBase64` / `lastFrameBase64` / `motionReferenceUrl`）
允许携带缓存戳，后端按路径匹配；前端也在发送前剥离，双保险。同类正则若出现在别处
（如 `SmartEditImageService`）用的是 `URI.getPath()`，天然剥离查询串，不受影响。

### 4.10 [P1] 素材上传只吃极窄格式、失败原因被吞掉 — 已解决（前后端）

**现象**：右键画布 →「上传」选择文件后弹「上传文件到服务器失败。」，看不到任何可判断的原因。

**根因**

| 环节 | 原因 |
| --- | --- |
| 前端 | `useAssetHandlers.handleContextUpload` 只把错误写进 `console`，用户侧统一显示「上传文件到服务器失败。」 |
| 后端 | `AiCanvasAssetService` 白名单极窄（仅 `png/jpg/jpeg/gif/webp/bmp` + 少量视频音频），且扩展名与 MIME 必须同时命中；`image/jpg`、`.jfif`、`.heic`、`.svg`、`.avif` 以及**没有扩展名**的文件一律 400 |

**修复**

- 后端 `AiCanvasAssetService`：
  - 扩展名白名单扩充（新增 `jpe`、`jfif`、`avif`、`apng`、`svg`、`ico`、`mkv`、`m4v`、`mpeg`、`3gp`、`ogv`、`opus`、`weba`、`aif`、`aiff` 等）。
  - MIME 校验改成「扩展名 → 规范 MIME」与「规范 MIME → 落库扩展名」两张表；别名 MIME（`image/jpg`、`image/pjpeg`、`image/x-png`、`image/x-ms-bmp`、`audio/x-wav`、`audio/x-m4a`、`audio/x-aiff`）先收敛成规范值再落库。因此 `image/jpg` 上传成功后 `mimeType` 存的是 `image/jpeg`。
  - 没有扩展名（或扩展名与 MIME 不一致）时按 MIME 归一化落库；`assets` 类型改由 MIME 前缀推导（`image/` / `video/` / `audio/`）。
- 后端 `AiCanvasAssetController` 内容接口补安全头：一律 `X-Content-Type-Options: nosniff`；`image/svg+xml` 追加 `Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'; sandbox`，避免直接打开素材地址时执行 SVG 内嵌脚本。
- 前端 `useAssetHandlers.ts`：新增 `describeUploadFailure()`，把后端原因翻成中文（未登录 / 超过 200MB / 配额用尽 / 不支持的格式 / 网络不通）；`file.type` 为空时按扩展名兜底判断；HEIC / HEIF 在本地就提示「请先转换为 JPG 或 PNG」。
- 前端 `ContextMenu.tsx` 的 `accept` 增加显式扩展名，避免部分 Windows 环境下「扩展名没有关联 MIME」的文件在文件选择框里被隐藏。

**接口契约**

- 支持的上传格式（扩展名 / MIME 任一命中即可）：
  - 图片：`png`(image/png)、`jpg`/`jpeg`/`jpe`/`jfif`(image/jpeg，兼容 image/jpg、image/pjpeg)、`gif`、`webp`、`bmp`、`avif`、`apng`、`svg`、`ico`；
  - 视频：`mp4`、`webm`、`mov`、`avi`、`mkv`、`m4v`、`mpeg`/`mpg`、`3gp`、`ogv`；
  - 音频：`mp3`、`wav`、`ogg`、`aac`、`m4a`、`flac`、`opus`、`weba`、`aif`/`aiff`。
- 仍不支持的格式返回 `400`，`msg` 形如 `Unsupported AI Canvas asset content type: image/heic`；前端会翻成中文提示。
- **HEIC / HEIF 仍未纳入**：主流浏览器无法解码，画布上会显示破图。若产品需要，应在后端新增转码步骤（解码 HEIC → 落库 JPEG），属于独立需求。

### 4.11 [P1] 视频全屏预览打开后一片空白 — 已解决（前端）

- 现象：视频节点悬浮工具栏的「全屏预览」（`ExpandedMediaModal`）打开后什么都不显示，只有黑底。
- 原因：预览弹窗自己按地址猜媒体类型 —— `url.includes('video') || url.endsWith('.mp4')`。
  但视频结果地址是受保护资源，形如 `/api/v1/ai-canvas/assets/{key}/content`（还可能带 `?t=` 缓存戳），
  既不含 `video` 也没有 `.mp4` 后缀，于是被判成图片，渲染成 `<img>` 指向 mp4，自然空白。
- 修复：类型不再靠猜 —— 节点知道自己是图片还是视频，`onExpand(url, kind)` 显式带上
  `'image' | 'video'`，经 `usePanelState.handleExpandImage` 存进 `expandedMediaKind` 传给弹窗；
  地址推断只作为兜底，且先去掉查询串 / hash 再比后缀（`mp4`/`webm`/`mov`/`m4v`/`ogv` 等）与 `/video/` 路径。
- 顺带补的两点：`<video>` 加 `playsInline` + `preload="auto"`；媒体加载失败时弹窗给出「视频/图片加载失败」提示，
  不再是无声的黑屏。
- 注意：受保护地址仍需 `installAuthedMediaObserver` 换成 blob URL 才能带 Bearer 读取，
  所以不要绕过全局 observer 直接给 `<video src>` 塞平台地址。

### 4.12 [P1] 素材库首次打开全是破图 — 已解决（前端）

- 现象：第一次打开画布素材库，缩略图全部显示为损坏图片；关掉重开又正常。
- 原因（三个问题叠在一起）：
  1. `<img src="/api/v1/ai-canvas/assets/{key}/content">` 挂载瞬间就发起请求，而 `<img>` 带不了
     `Authorization`，服务端 401；全局媒体观察器是**异步 blob 替换**，等 `resolveMediaUrl` 回来时，
     图片早已进入错误态。
  2. 素材库的 `onError` 把 `src` 改成一张 base64 占位图并 `onerror = null`，于是观察器的
     竞态校验（`getAttribute('src') === 原地址`）永远不成立，blob 到了也不会再替换 —— 一直破图。
     那段 base64 本身还是坏的（`PC9lyxpbmU+` 不是合法 base64），所以占位图也解不出来。
  3. 素材含视频（`asset.type === 'video'`），而缩略图统一用 `<img>` 渲染，视频源必然解不出来。
- 修复：新增 `hooks/useResolvedMediaUrl.ts` —— 受保护地址**先取字节、拿到 blob URL 再给 `src`**，
  解析完成前不设 `src`，浏览器不会发出那次无鉴权请求；非受保护地址（http(s)/data/blob）同步返回。
  素材库改用 `AssetThumbnail`：按 `asset.type` 分流 `<img>` / `<video muted preload=metadata>`，
  失败时才显示「无法预览」占位（不再改写 `src`），加载中显示骨架。
- 二次打开正常的解释：`mediaUrlCache` 命中已解析的 blob，替换发生在请求之前。
- 后续可推广：`HistoryPanel`、`WorkflowPanel`（`LazyImage`）、`ChatPanel` 仍走「先发请求再观察替换」，
  首次打开同样会闪一下破图，若体验不可接受，统一换成 `useResolvedMediaUrl`。

---

## 5. 已移除 / 隐藏的旧接口

旧版 TwitCanva 使用了一批后端**并不存在**的接口，新版已移除或改为走平台接口：

| 旧接口 | 处理方式 |
| --- | --- |
| `POST /api/trim-video` | 改为 `POST /api/v1/ai-canvas/videos/trim` |
| `GET /api/generation-status/{nodeId}` | 移除；生成结果同步返回，不再轮询该接口 |
| `GET/POST /api/library` | 改为 `GET/POST /api/v1/ai-canvas/assets` |
| `POST /api/gemini` | 改为 `/prompt/*` 与 `/storyboard/*` 系列接口 |
| 旧式 `/api/storyboard*` | 改为 `/api/v1/ai-canvas/storyboard/*` |
| `http://localhost:3001/api/twitter*` | 已移除调用（功能隐藏，见下） |
| `http://localhost:3001/api/tiktok*` | 已移除调用（功能隐藏，见下） |

### 社交发布（X / TikTok）

整体关闭，由 `twitcanva/src/App.tsx` 的常量 `SOCIAL_INTEGRATIONS_ENABLED = false` 控制：
发布入口、导入入口与回调都不再渲染；相关组件（`TwitterPostModal`、`TikTokPostModal`、
`TikTokImportModal`）保留但不可达。后端没有对应的发布 / 导入接口。

### 调整镜头角度（Camera Angle）

后端没有对应接口。前端走**外部**服务：`VITE_MODAL_CAMERA_ENDPOINT`
（`services/cameraAngleService.ts`）。未配置时点击会提示
「未配置镜头角度服务地址，请在 .env.local 中设置 VITE_MODAL_CAMERA_ENDPOINT」。
如需并入后端，需要新增一个等价接口（例如 `POST /camera-angle`）。

### 本地模型

后端 `GET /local-models` 返回 `{ id, name, type, description }`；前端把 `type`
归一化为 `image | video | lora | controlnet` 并附中文标签。拉取失败时返回空数组，
UI 显示为空列表，不阻塞画布。

---

## 6. 端到端自查清单

1. 先在 `twitcanva/` 执行 `pnpm build`，产物落到 `public/twitcanva/`。
2. 前台 `pnpm dev`（默认 `5174`）或生产同源服务启动后，访问 `/canvas`。
3. 用演示账号登录（`demo / 123456`）拿到 `boundary_chat_token`。
4. 逐项验证：素材上传/删除、图像生成、视频生成、视频裁剪、分镜脚本、
   灵感画板会话、画布保存/读取/删除、封面设置。
5. 视频生成、镜头角度、社交发布三项受外部依赖影响，按第 4、5 节的降级策略预期表现：
   - 视频生成未配置供应商时，画布应显示后端中文提示（而非 `Service Unavailable`）；
   - 后端接入异步供应商后，`async=true` 的任务应经轮询落到成功 / 失败态；
   - 镜头角度依赖 `VITE_MODAL_CAMERA_ENDPOINT`，社交发布整体关闭。

### 本轮已验证（自动化脚本）

| 脚本 | 覆盖 | 结果 |
| --- | --- | --- |
| `.codex/verify-new-canvas.cjs` | 路由守卫、登录、`/canvas` 与 `/canvas/old` 加载、无 4xx/5xx | 通过 |
| `.codex/verify-video-error-zh.cjs` | 从 UI 触发视频生成，读节点错误文案（Q2） | 通过：显示「视频生成服务未配置：…」，不再出现 `Service Unavailable` |
| `.codex/verify-video-poll.cjs` | iframe 内 mock `fetch` 造异步任务，验证 `generateVideo()` 轮询（Q1） | 通过：观察到 3 次 `GET /tasks/{taskId}` 轮询并落到成功态 |
| `.codex/verify-model-catalog.cjs` | 打开图片节点模型下拉，核对展示后端真实模型目录且不再出现旧硬编码 | 通过：8 条真实模型全部可见，旧 `gpt-image-1.5` / `gemini-pro` 不再出现 |
| `.codex/verify-canvas-resume.cjs` | 预置一条含残留 `loading` 节点与自定义视口的工作流，写入本地「上次工作流」键后打开 `/canvas`；再清键、新建节点、等待自动保存、刷新 | 通过：2 个节点自动恢复、结果图正常显示、无「正在重新生成」/「生成中…」、缩放恢复为 0.75；新建节点 1.5s 内自动保存，刷新后节点仍在（截图 `.codex/canvas-resume.png`） |
| `.codex/verify-img2img-ref-cache.cjs` | 预置「父图结果地址带 `?t=` → 子节点图生图」工作流，打开 `/canvas` 自动恢复后选中子节点并点「生成」，拦截真实 `POST /images/generations` | 通过：`referenceUrls` 回传为 `/api/v1/ai-canvas/assets/seed-key/content`，`?t=` 已被剥离（截图 `.codex/img2img-ref-cache.png`） |
| `.codex/verify-asset-upload.cjs` | 右键画布「上传」依次注入 PNG / SVG / HEIC，读 `POST /api/v1/ai-canvas/assets` 的状态、页面 alert 与节点增量（Q11） | 通过：PNG 与 SVG 均 200 且各新增 1 个节点、无报错；HEIC 不发起请求并提示「HEIC / HEIF 格式浏览器无法直接显示，请先转换为 JPG 或 PNG 再上传。」 |

Q1 的轮询分支在后端接入真实视频供应商前不会被自然触发，脚本用 mock 覆盖了该契约；
接入后可再跑一次真实链路复核。

