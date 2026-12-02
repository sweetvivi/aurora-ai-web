/** 单条消息正文上限，与后端 ChatMessagePayload.content @Size(max=32000) 对齐 */
export const CHAT_MAX_CONTENT_CHARS = 32_000
/** 接近上限时开始显示字数提示 */
export const CHAT_CONTENT_WARN_CHARS = 28_000
