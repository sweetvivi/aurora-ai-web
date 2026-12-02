<script setup lang="ts">
/**
 * 智能体的「开始创作」面板（表单形态）
 * ==================================
 *
 * 参考站（ai1foo）的智能体详情页里，少数智能体配了「自定义界面」：左侧一组表单，
 * 填完点「立即生成」，右侧照旧是对话区。这里就是那块的实现。
 *
 * 数据完全来自被引用的电商工具（`commerce_tools.form_schema`），本组件不持有任何
 * 工具清单，也不复制 schema —— 运营改工具，这里自动跟着变：
 *
 *   uploads → 上传槽（顺序即「第几张图」的语义，提交时必须按顺序塞进 files）
 *   fields  → chips / select / text / textarea 四种控件
 *
 * 提交流程交给父组件：本组件只负责校验与整理成 `{ files, params, prompt }`。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { useMessage } from '@/composables/useMessage'
import {
  FORM_UPLOAD_ROLES,
  ROLE_LABELS,
  type CommerceFieldSchema,
  type CommerceTool,
  type UploadRole,
} from '@/views/e-commerce/data'
import CommerceIcon from '@/views/e-commerce/CommerceIcon.vue'

const props = withDefaults(
  defineProps<{
    tool: CommerceTool
    /** 生成中：按钮禁用并显示进度文案 */
    busy?: boolean
  }>(),
  { busy: false },
)

const emit = defineEmits<{
  submit: [
    payload: { files: File[]; params: { label: string; value: string }[]; prompt: string },
  ]
}>()

const message = useMessage()

interface Slot {
  key: string
  label: string
  hint: string
  required: boolean
}

/**
 * 上传槽：优先用工具自己的 schema；老工具没有 schema 时按 `form` 推导（与工作台一致）。
 */
const slots = computed<Slot[]>(() => {
  const schema = props.tool.schema
  if (schema?.uploads?.length) {
    return schema.uploads.map((slot) => ({
      key: slot.key,
      label: slot.label,
      hint: slot.hint ?? '',
      // 默认必填：与工作台同一条规则，选填必须显式写 false
      required: slot.required !== false,
    }))
  }
  if (props.tool.uploadLabels) {
    return Object.entries(props.tool.uploadLabels).map(([role, meta]) => ({
      key: role,
      label: meta.label || ROLE_LABELS[role as UploadRole].label,
      hint: meta.description || ROLE_LABELS[role as UploadRole].description,
      required: true,
    }))
  }
  return FORM_UPLOAD_ROLES[props.tool.form].map((role) => ({
    key: role,
    label: ROLE_LABELS[role].label,
    hint: ROLE_LABELS[role].description,
    required: true,
  }))
})

const fields = computed<CommerceFieldSchema[]>(() => props.tool.schema?.fields ?? [])

interface Picked {
  file: File
  preview: string
}

const picked = reactive<Record<string, Picked | null>>({})
const values = reactive<Record<string, string | string[]>>({})
const prompt = ref('')
const inputRefs = ref<Record<string, HTMLInputElement | null>>({})

function resetForm() {
  for (const slot of slots.value) picked[slot.key] = null
  for (const field of fields.value) values[field.key] = field.type === 'chips' ? [] : ''
  prompt.value = ''
}

// 切换被引用的工具时整体重置，避免上一张图/上一组参数串到新工具上
watch(
  () => props.tool.value,
  () => {
    clearPreviews()
    resetForm()
  },
  { immediate: true },
)

function clearPreviews() {
  for (const item of Object.values(picked)) {
    if (item) URL.revokeObjectURL(item.preview)
  }
}

function pick(slot: Slot) {
  inputRefs.value[slot.key]?.click()
}

function onFile(slot: Slot, event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // 清空 value：连续选同一张图也要触发 change
  input.value = ''
  if (!file) return
  if (!file.type.startsWith('image/')) {
    message.warning('请选择图片文件')
    return
  }
  if (file.size > 10 * 1024 * 1024) {
    message.warning('单张图片不能超过 10MB')
    return
  }
  remove(slot)
  picked[slot.key] = { file, preview: URL.createObjectURL(file) }
}

function remove(slot: Slot) {
  const current = picked[slot.key]
  if (!current) return
  URL.revokeObjectURL(current.preview)
  picked[slot.key] = null
}

onBeforeUnmount(clearPreviews)

/* ---------------------------- 表单值 ---------------------------- */

function isSelected(field: CommerceFieldSchema, option: string): boolean {
  const value = values[field.key]
  return Array.isArray(value) ? value.includes(option) : value === option
}

function toggleOption(field: CommerceFieldSchema, option: string) {
  if (field.multiple) {
    const current = values[field.key]
    const list = Array.isArray(current) ? [...current] : []
    const index = list.indexOf(option)
    if (index >= 0) list.splice(index, 1)
    else list.push(option)
    values[field.key] = list
    return
  }
  values[field.key] = values[field.key] === option ? '' : option
}

function textOf(key: string): string {
  const value = values[key]
  return typeof value === 'string' ? value : ''
}

function setText(key: string, text: string) {
  values[key] = text
}

/* ---------------------------- 提交 ---------------------------- */

const filledSlots = computed(() => slots.value.filter((slot) => picked[slot.key]))

const missing = computed(() => {
  const absent = slots.value.filter((slot) => slot.required && !picked[slot.key])
  const empty = fields.value.filter((field) => {
    if (!field.required) return false
    const value = values[field.key]
    return Array.isArray(value) ? value.length === 0 : !value?.trim()
  })
  return [...absent.map((slot) => slot.label), ...empty.map((field) => field.label)]
})

const canSubmit = computed(() => !props.busy && missing.value.length === 0 && filledSlots.value.length > 0)

function submit() {
  if (props.busy) return
  if (!filledSlots.value.length) {
    message.warning('请先上传参考图片')
    return
  }
  if (missing.value.length) {
    message.warning(`还差：${missing.value.join('、')}`)
    return
  }

  // files 必须按槽位顺序排列：后端就是按顺序讲「第几张图是什么」的
  const files = slots.value
    .map((slot) => picked[slot.key]?.file)
    .filter((file): file is File => Boolean(file))

  const params: { label: string; value: string }[] = []
  for (const field of fields.value) {
    const value = values[field.key]
    const text = Array.isArray(value) ? value.join('、') : (value ?? '').trim()
    if (text) params.push({ label: field.label, value: text })
  }

  emit('submit', { files, params, prompt: prompt.value.trim() })
}
</script>

<template>
  <aside class="tool-panel">
    <header class="tool-panel__head">
      <span class="tool-panel__icon" :style="{ background: tool.accent || '#eef4ff' }">
        <CommerceIcon :glyph="tool.glyph" :icon-url="tool.iconUrl" />
      </span>
      <div class="tool-panel__title">
        <strong>开始创作</strong>
        <span>{{ tool.label }}</span>
      </div>
    </header>

    <div class="tool-panel__body">
      <div v-for="slot in slots" :key="slot.key" class="tool-panel__field">
        <div class="tool-panel__label">
          {{ slot.label }}<span v-if="slot.required" class="required">*</span>
        </div>

        <input
          :ref="(el) => { inputRefs[slot.key] = el as HTMLInputElement | null }"
          type="file"
          accept="image/*"
          class="hidden"
          @change="onFile(slot, $event)"
        />

        <figure v-if="picked[slot.key]" class="tool-panel__picked">
          <img :src="picked[slot.key]?.preview" :alt="slot.label" />
          <button type="button" title="移除" @click="remove(slot)">
            <i class="ri-close-line"></i>
          </button>
        </figure>
        <button v-else type="button" class="tool-panel__uploader" @click="pick(slot)">
          <i class="ri-image-add-line"></i>
          <span>{{ slot.hint || '点击上传图片' }}</span>
        </button>
      </div>

      <div v-for="field in fields" :key="field.key" class="tool-panel__field">
        <div class="tool-panel__label">
          {{ field.label }}<span v-if="field.required" class="required">*</span>
        </div>

        <div v-if="field.type === 'chips'" class="tool-panel__chips">
          <button
            v-for="option in field.options ?? []"
            :key="option"
            type="button"
            :class="{ active: isSelected(field, option) }"
            @click="toggleOption(field, option)"
          >
            {{ option }}
          </button>
        </div>

        <select
          v-else-if="field.type === 'select'"
          class="tool-panel__control"
          :value="textOf(field.key)"
          @change="setText(field.key, ($event.target as HTMLSelectElement).value)"
        >
          <option value="">{{ field.placeholder || '请选择' }}</option>
          <option v-for="option in field.options ?? []" :key="option" :value="option">
            {{ option }}
          </option>
        </select>

        <textarea
          v-else-if="field.type === 'textarea'"
          class="tool-panel__control"
          rows="3"
          :value="textOf(field.key)"
          :placeholder="field.placeholder || '选填'"
          @input="setText(field.key, ($event.target as HTMLTextAreaElement).value)"
        ></textarea>

        <input
          v-else
          class="tool-panel__control"
          :value="textOf(field.key)"
          :placeholder="field.placeholder || '选填'"
          @input="setText(field.key, ($event.target as HTMLInputElement).value)"
        />

        <p v-if="field.hint" class="tool-panel__hint">{{ field.hint }}</p>
      </div>

      <div class="tool-panel__field">
        <div class="tool-panel__label">补充要求</div>
        <textarea
          v-model="prompt"
          class="tool-panel__control"
          rows="3"
          placeholder="选填：还有别的要求写在这里"
        ></textarea>
      </div>
    </div>

    <footer class="tool-panel__foot">
      <button type="button" class="tool-panel__submit" :disabled="!canSubmit" @click="submit">
        <i :class="busy ? 'ri-loader-3-line spin' : 'ri-magic-line'"></i>
        {{ busy ? '生成中…' : '立即生成' }}
      </button>
      <p v-if="missing.length" class="tool-panel__foot-hint">
        还差：{{ missing.join('、') }}
      </p>
      <p v-else-if="tool.schema?.credits?.note" class="tool-panel__foot-hint">
        {{ tool.schema.credits.note }}
      </p>
    </footer>
  </aside>
</template>

<style scoped>
.tool-panel {
  display: flex;
  flex: 0 0 288px;
  flex-direction: column;
  min-height: 0;
  border-right: 1px solid #f0f0f0;
  background: #fff;
}

.tool-panel__head {
  display: flex;
  flex: 0 0 52px;
  align-items: center;
  gap: 8px;
  padding: 0 14px;
  border-bottom: 1px solid #f5f5f5;
}

.tool-panel__icon {
  display: inline-flex;
  flex: 0 0 30px;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  overflow: hidden;
  border-radius: 8px;
  color: #2b77f5;
  font-size: 15px;
}

.tool-panel__title {
  display: flex;
  min-width: 0;
  flex-direction: column;
  line-height: 1.3;
}

.tool-panel__title strong {
  color: #0f172a;
  font-size: 13px;
  font-weight: 600;
}

.tool-panel__title span {
  overflow: hidden;
  color: #94a3b8;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tool-panel__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 14px;
}

.tool-panel__field + .tool-panel__field {
  margin-top: 14px;
}

.tool-panel__label {
  margin-bottom: 6px;
  color: #334155;
  font-size: 12px;
  font-weight: 500;
}

.required {
  margin-left: 2px;
  color: #f56c6c;
}

.tool-panel__uploader {
  display: flex;
  width: 100%;
  min-height: 62px;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 8px;
  border: 1px dashed #d8e0ec;
  border-radius: 8px;
  background: #fafcff;
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.4;
  text-align: center;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease;
}

.tool-panel__uploader:hover {
  border-color: #2b77f5;
  color: #2b77f5;
}

.tool-panel__uploader i {
  font-size: 18px;
}

.tool-panel__picked {
  position: relative;
  margin: 0;
  overflow: hidden;
  border: 1px solid #eef2f7;
  border-radius: 8px;
}

.tool-panel__picked img {
  display: block;
  width: 100%;
  height: 96px;
  object-fit: cover;
}

.tool-panel__picked button {
  position: absolute;
  top: 4px;
  right: 4px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 50%;
  background: rgba(15, 23, 42, 0.55);
  color: #fff;
  font-size: 12px;
  cursor: pointer;
}

.tool-panel__chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.tool-panel__chips button {
  padding: 4px 9px;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  color: #475569;
  font-size: 11px;
  cursor: pointer;
  transition:
    border-color 0.15s ease,
    color 0.15s ease,
    background 0.15s ease;
}

.tool-panel__chips button.active {
  border-color: #2b77f5;
  background: #eef4ff;
  color: #2b77f5;
}

.tool-panel__control {
  width: 100%;
  padding: 7px 9px;
  border: 1px solid #e2e8f0;
  border-radius: 7px;
  outline: 0;
  background: #fff;
  color: #334155;
  font-family: inherit;
  font-size: 12px;
  line-height: 1.5;
  resize: vertical;
}

.tool-panel__control:focus {
  border-color: #2b77f5;
}

.tool-panel__hint {
  margin: 5px 0 0;
  color: #a3aebf;
  font-size: 11px;
  line-height: 1.4;
}

.tool-panel__foot {
  flex: 0 0 auto;
  padding: 12px 14px 14px;
  border-top: 1px solid #f5f5f5;
}

.tool-panel__submit {
  display: inline-flex;
  width: 100%;
  height: 38px;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  border-radius: 9px;
  background: linear-gradient(90deg, #37c5f0, #2b77f5);
  color: #fff;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  transition: opacity 0.15s ease;
}

.tool-panel__submit:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.tool-panel__foot-hint {
  margin: 8px 0 0;
  color: #a3aebf;
  font-size: 11px;
  line-height: 1.4;
  text-align: center;
}
</style>
