# Drawing Studio Backend API

绘画子页面（`/painting` → `src/views/painting/PaintingView.vue`）对接的后端为
`http://localhost:18080`（Vite 代理：`.env.development` 的 `VITE_PROXY_TARGET`，
接口前缀 `/api/v1`）。接口文档：`http://localhost:18080/doc.html`。

## 数据模型

后端没有独立的「绘画作品」表，一张作品在服务端的真实形态是：

```
conversation（标题 = "AI绘画：{prompt}"）  ←→  file（asset_type=generated）
```

文生图结果以 `assetType=generated` 挂在 `AI绘画：` 会话下；智能修图结果以
`assetType=edit_result` 保存，没有绘画会话归属。页面作品列表同时展示这两种结果，
但不会把 `reference` 或 `chat_attachment` 算作生成图片。

## 已对接接口

| Endpoint | Method | 页面用途 | 代码位置 |
| --- | --- | --- | --- |
| `/api/v1/auth/login` | `POST` | 登录（使用本机后端已创建的测试账号，不内置默认口令） | `src/api/auth.ts` |
| `/api/v1/auth/me` | `GET` | 顶栏头像（`avatarUrl`）、会员身份（`vipExpiresAt`）、昵称 | `src/api/auth.ts` |
| `/api/v1/conversations` | `POST` | 生成前先建会话（作品容器），标题 `AI绘画：{prompt}` | `createPainting` |
| `/api/v1/conversations/{id}/messages` | `POST` | 追加一条用户消息（不触发模型） | `createPainting` |
| `/api/v1/images/generations` | `POST` | 文生图。入参 `prompt / model / size / quality / count / conversationId`；返回 `images[].{fileId,url,owned,assetType,mimeType,revisedPrompt}`，生成结果固定为 `generated` | `createPainting` |
| `/api/v1/models` | `GET` | 图像模型目录（筛选 `modelType=IMAGE`），驱动模型下拉与侧栏模型入口；当前返回 `gpt-image-2`、`gpt-image-2.5-flare`、`gpt-image-2.5-sunburst` | `fetchPaintingModels` |
| `/api/v1/conversations` | `GET` | 作品列表（本地按 `AI绘画：` 前缀过滤） | `fetchPaintingGallery` |
| `/api/v1/files` | `GET` | 作品图片本体（先按 `mimeType=image/*`、再保留 `assetType=generated/edit_result`，本地按 `conversationId` 归组）；旧接口无 `assetType` 时退回会话归属判断 | `fetchPaintingGallery` |
| `/api/v1/files` | `POST` | 参考图上传（`multipart/form-data`，字段名 `file`） | `uploadPaintingAsset` |
| `/api/v1/files/{id}` | `DELETE` | 删除单张作品图片 | `removePaintingImage` |
| `/api/v1/conversations/{id}` | `DELETE` | 删除整件作品（连带附件） | `removePainting` |

说明：

- 生成接口在「上游以内联 base64 返回」时会把图片落到本平台存储，此时 `url` =
  `/api/v1/files/{id}/content`、`owned=true`，可直接 `<img>` 展示并下载；上游只给临时
  直链时 `owned=false` 且 `fileId=null`，此时页面不给删除入口。
- 作品列表由 **2 个请求**组成（会话 + 附件），不再对每个会话单独请求 `files`。
- 附件用途字段为 `assetType`，枚举是 `reference / generated / edit_result / chat_attachment`；
  画廊统计 `generated` 与 `edit_result`，用户上传的参考图和普通聊天附件不会进入。
- 智能修图结果没有绘画会话 ID，页面以「智能修图结果 / 智能修图」展示，并禁用直接重新生成。
- 参考图上传本身可用，但生图接口只接受文本提示词，**没有 img2img 入参**，因此参考图
  目前不参与生成，页面上有明确提示。
- 模型目录请求失败时页面保留「服务端默认模型」兜底；此时生成请求不传 `model`，由后端
  `app.llm.image-model` 决定实际模型。

## 缺失接口（后端尚未提供，页面已留兜底）

| 缺失接口 | Method | 页面表现 |
| --- | --- | --- |
| `/api/v1/videos/generations` | `POST` | 生成器「视频」切换、AI视频卡片、产品宣传视频 → 提示「接口暂未提供」 |
| `/api/v1/images/edits`（抠图 / 扩图 / 消除 / 修复 / 风格转换…） | `POST` | 侧栏与工具矩阵里的非「文生图」工具 → 切换后提示，生成时按文生图提交 |
| `/api/v1/user/credits`（积分余额） | `GET` | 顶栏「19点」与「8 积分」为前端常量，点击提示接口缺失 |
| `/api/v1/paintings`（独立作品广场列表） | `GET` | 「作品广场」改为滚动定位到页面内的「生成结果」区（数据来自 conversations + files） |
| `/api/v1/paintings/{id}`（作品删除） | `DELETE` | 当前用 `DELETE /files/{id}` 删单张、`DELETE /conversations/{id}` 删整组 |
| `/api/v1/download/client`、电商/做视频/拍写真/搞设计等聚合入口 | — | 点击提示「接口暂未提供」 |

## 后端配置前提

当前运行中的 `18080` 后端里，`gpt-image-2` 绑定到 `demo-relay-image` 图像供应商，
供应商配置里已有密钥，`POST /api/v1/images/generations` 会通过该供应商的 OpenAI 兼容接口出图。

如果模型没有绑定供应商或供应商密钥为空，接口会返回 `502`：

```json
{
  "status": 502,
  "message": "Image generation is not configured, set app.llm.image-api-key or the LLM_IMAGE_API_KEY environment variable"
}
```

也可以在后端（`D:\hub\backend-service`，Spring Boot）启动时补上环境变量作为兜底：

```bash
LLM_IMAGE_API_KEY=<Aurora图像组密钥> LLM_IMAGE_MODEL=gpt-image-2 java -jar ...
```

页面会把这条 502 翻译成「后端未配置图像生成密钥（LLM_IMAGE_API_KEY），当前无法出图」。
