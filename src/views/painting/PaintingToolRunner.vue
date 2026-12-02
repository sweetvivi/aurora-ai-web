<script setup lang="ts">
/**
 * 单个绘画工具的工作面板
 * ====================
 *
 * 左栏是工具自己的表单（直接复用智能体详情页那套 `AgentToolPanel`，读同一份
 * `commerce_tools.form_schema`），右栏是本轮的生成结果。
 *
 * 为什么复用而不是另写一套：后端只有一条生成链路
 * （`POST /commerce/tools/{toolKey}/compose/stream`），表单 schema 也只有一种结构。
 * 另写一套等于把「第几张图是什么」「必填项校验」这些规则再实现一遍。
 *
 * 结果**不写进 `turns`**、也不进绘画页的作品列表：compose 不落 `agent_chat_messages`，
 * 塞进消息流会让「刷新后消失」看起来像 bug。所以这里是独立的结果区，刷新即清空。
 */
import { computed, onBeforeUnmount, ref } from 'vue'
import { useMessage } from '@/composables/useMessage'
import { useLoginGate } from '@/composables/useLoginGate'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { downloadMediaFile } from '@/utils/protectedMedia'
import { syncImagesToCanvasLibrary } from '@/utils/canvasAssetSync'
import { toUserMessage } from '@/utils/backendError'
import { streamComposeTool } from '@/api/eCommerce'
import type { CommerceTool } from '@/views/e-commerce/data'
import AgentToolPanel from '@/views/agent/components/AgentToolPanel.vue'
import CommerceIcon from '@/views/e-commerce/CommerceIcon.vue'
import ImageLightbox from '@/components/ImageLightbox.vue'

const props = defineProps<{
  tool: CommerceTool
}>()

const emit = defineEmits<{
  back: []
}>()

const message = useMessage()
const { requireLogin } = useLoginGate()
const media = useProtectedMedia()

const busy = ref(false)
const errorText = ref('')
/** 模型在出图前后说的话，让等待过程能解释 */
const narration = ref('')
const images = ref<string[]>([])
const previewUrl = ref('')
let controller: AbortController | null = null

const hasResult = computed(() => images.value.length > 0)

/**
 * 右栏「怎么用」。
 *
 * 只在**还没有结果**时显示：用户刚点进来，最想知道的是这工具要传什么、有没有坑；
 * 出图之后这块会把结果挤下去，反而碍事。内容全部来自 `schema.guide`（后端下发，
 * 管理端可视化编辑），组件里不写死任何一条。
 */
const guide = computed(() => {
  const value = props.tool.schema?.guide
  if (!value) return null
  const steps = (value.steps ?? []).filter((step) => step.trim())
  const tips = (value.tips ?? []).filter((tip) => tip.trim())
  if (!value.intro?.trim() && !steps.length && !tips.length) return null
  return { intro: value.intro?.trim() ?? '', steps, tips }
})

async function onSubmit(payload: {
  files: File[]
  params: { label: string; value: string }[]
  prompt: string
}) {
  if (!requireLogin()) return

  busy.value = true
  errorText.value = ''
  narration.value = ''
  images.value = []
  controller = new AbortController()

  try {
    const result = await streamComposeTool({
      toolKey: props.tool.value,
      files: payload.files,
      prompt: payload.prompt,
      params: payload.params,
      signal: controller.signal,
      onDelta: (text) => {
        narration.value += text
      },
    })

    if (!result.images.length) throw new Error('模型没有返回可用图片')
    images.value = result.images
    // 受保护地址要换成 blob 才能显示；逐张加载，谁先好谁先出
    void media.loadMany(result.images)
    message.success('生成完成')

    // 同步进 AI 画布素材库（只建引用，不复制字节），失败静默
    void syncImagesToCanvasLibrary(result.images, {
      prompt: payload.prompt,
      label: props.tool.label,
    })
  } catch (error) {
    // 用户主动停止不算失败
    if (controller?.signal.aborted) {
      message.info('已停止生成')
      return
    }
    errorText.value = toUserMessage(error, 'generate')
    message.error(errorText.value)
  } finally {
    busy.value = false
    controller = null
  }
}

function stop() {
  controller?.abort()
}

async function download(url: string, index: number) {
  try {
    const safeName = props.tool.label.replace(/[\\/:*?"<>|]/g, '')
    await downloadMediaFile(url, `${safeName}-${index + 1}.png`)
  } catch {
    message.error('下载失败，请重试')
  }
}

function openPreview(url: string) {
  const display = media.displayUrl(url)
  if (display) previewUrl.value = display
}

function back() {
  // 生成中返回会留下一个还在跑的上游请求，先停掉
  controller?.abort()
  emit('back')
}

onBeforeUnmount(() => controller?.abort())
</script>

<template>
  <div class="tool-runner">
    <header class="runner-head">
      <button type="button" class="runner-back" @click="back">
        <i class="ri-arrow-left-line"></i>
        工具库
      </button>
      <span class="runner-icon" :style="{ background: tool.accent || '#eef4ff' }">
        <CommerceIcon :glyph="tool.glyph" :icon-url="tool.iconUrl" />
      </span>
      <div class="runner-name">
        <strong>{{ tool.label }}</strong>
        <span>{{ tool.description }}</span>
      </div>
    </header>

    <div class="runner-body">
      <AgentToolPanel :tool="tool" :busy="busy" @submit="onSubmit" />

      <section class="runner-result">
        <div v-if="busy && !hasResult" class="result-empty">
          <span class="app-loading-spinner app-loading-spinner--small"></span>
          <p class="result-hint">{{ narration || '正在生成，4K 或复杂修图会慢一些…' }}</p>
          <button type="button" class="result-stop" @click="stop">停止</button>
        </div>

        <div v-else-if="errorText" class="result-empty result-empty--error">
          <i class="ri-error-warning-line"></i>
          <p class="result-hint">{{ errorText }}</p>
        </div>

        <template v-else-if="hasResult">
          <div class="result-grid">
            <figure
              v-for="(url, index) in images"
              :key="url"
              class="result-card"
              @click="openPreview(url)"
            >
              <img v-if="media.displayUrl(url)" :src="media.displayUrl(url)" :alt="tool.label" />
              <div v-else class="result-loading">
                <span class="app-loading-spinner app-loading-spinner--small"></span>
              </div>
              <button type="button" title="下载" @click.stop="download(url, index)">
                <i class="ri-download-2-line"></i>
              </button>
            </figure>
          </div>
          <p v-if="narration" class="result-narration">{{ narration }}</p>
        </template>

        <section v-else-if="guide" class="result-guide">
          <h2>{{ tool.label }}怎么用</h2>
          <p v-if="guide.intro" class="guide-intro">{{ guide.intro }}</p>

          <div v-if="guide.steps.length" class="guide-block">
            <h3>操作步骤</h3>
            <ol>
              <li v-for="(step, index) in guide.steps" :key="index">{{ step }}</li>
            </ol>
          </div>

          <div v-if="guide.tips.length" class="guide-block guide-block--tips">
            <h3>实用技巧</h3>
            <ul>
              <li v-for="(tip, index) in guide.tips" :key="index">{{ tip }}</li>
            </ul>
          </div>

          <p class="guide-foot">
            填好左侧表单，点「立即生成」。<span v-if="tool.schema?.credits?.note">{{ tool.schema.credits.note }}</span>
          </p>
        </section>

        <div v-else class="result-empty">
          <i class="ri-image-2-line"></i>
          <p class="result-hint">填好左侧表单，点「立即生成」。</p>
          <p v-if="tool.schema?.credits?.note" class="result-note">{{ tool.schema.credits.note }}</p>
        </div>
      </section>
    </div>

    <ImageLightbox v-if="previewUrl" :url="previewUrl" @close="previewUrl = ''" />
  </div>
</template>

<style scoped>
.tool-runner {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid #eef1f5;
  border-radius: 16px;
  background: #fff;
}

.runner-head {
  display: flex;
  flex: 0 0 60px;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border-bottom: 1px solid #f4f6f9;
}

.runner-back {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 5px 10px 5px 6px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  color: #475569;
  font-size: 12px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.runner-back:hover {
  border-color: #10b981;
  color: #0f766e;
}

.runner-icon {
  display: inline-flex;
  width: 34px;
  height: 34px;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  color: #fff;
  font-size: 16px;
}

.runner-name {
  display: flex;
  min-width: 0;
  flex-direction: column;
  line-height: 1.35;
}

.runner-name strong {
  color: #0f172a;
  font-size: 14px;
  font-weight: 700;
}

.runner-name span {
  overflow: hidden;
  color: #94a3b8;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.runner-body {
  display: flex;
  flex: 1;
  min-height: 0;
}

.runner-result {
  display: flex;
  flex: 1;
  min-width: 0;
  flex-direction: column;
  overflow-y: auto;
  padding: 20px;
  background: #fbfcfd;
}

.result-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: #a3aebf;
}

.result-empty i {
  color: #cbd5e1;
  font-size: 36px;
}

.result-empty--error {
  color: #b91c1c;
}

.result-empty--error i {
  color: #fca5a5;
}

.result-hint {
  margin: 0;
  max-width: 320px;
  font-size: 13px;
  line-height: 1.6;
  text-align: center;
}

.result-note {
  margin: 0;
  color: #cbd5e1;
  font-size: 11px;
}

/* ---------- 右栏使用指南（schema.guide，没出结果时占位） ---------- */

.result-guide {
  align-self: flex-start;
  max-width: 560px;
}

.result-guide h2 {
  margin: 0 0 6px;
  color: #0f172a;
  font-size: 15px;
  font-weight: 700;
}

.guide-intro {
  margin: 0;
  color: #64748b;
  font-size: 13px;
  line-height: 1.75;
}

.guide-block {
  margin-top: 18px;
}

.guide-block h3 {
  margin: 0 0 8px;
  color: #334155;
  font-size: 12px;
  font-weight: 700;
}

.guide-block ol,
.guide-block ul {
  margin: 0;
  padding-left: 18px;
  color: #475569;
  font-size: 13px;
  line-height: 1.9;
}

.guide-block--tips {
  padding: 12px 14px;
  border-radius: 10px;
  background: #f0fdf9;
}

.guide-block--tips h3 {
  color: #0f766e;
}

.guide-block--tips ul {
  color: #0f766e;
}

.guide-foot {
  margin: 20px 0 0;
  padding-top: 12px;
  border-top: 1px dashed #e5e7eb;
  color: #94a3b8;
  font-size: 12px;
}

.result-stop {
  padding: 5px 14px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  color: #475569;
  font-size: 12px;
  cursor: pointer;
}

.result-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 14px;
  align-content: start;
}

.result-card {
  position: relative;
  margin: 0;
  overflow: hidden;
  border: 1px solid #eef1f5;
  border-radius: 12px;
  background: #fff;
  cursor: zoom-in;
}

.result-card img {
  display: block;
  width: 100%;
  aspect-ratio: 1;
  object-fit: contain;
  background: #f8fafc;
}

.result-loading {
  display: flex;
  aspect-ratio: 1;
  align-items: center;
  justify-content: center;
}

.result-card button {
  position: absolute;
  right: 8px;
  bottom: 8px;
  display: inline-flex;
  width: 28px;
  height: 28px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: rgb(15 23 42 / 55%);
  color: #fff;
  font-size: 14px;
  cursor: pointer;
}

.result-narration {
  margin: 16px 0 0;
  padding: 12px 14px;
  border-radius: 10px;
  background: #fff;
  color: #64748b;
  font-size: 12px;
  line-height: 1.7;
  white-space: pre-wrap;
}
</style>
