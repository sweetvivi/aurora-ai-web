<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { ElMessage } from 'element-plus'
import type { AgentPanelConfig, AgentPanelField } from '@/api/agent'
import { clearLegacyFormDrafts, formDraftKey, readFormDraft, saveFormDraft } from './formDraft'
import { useAuthStore } from '@/stores/auth'

const props = withDefaults(
  defineProps<{ config: AgentPanelConfig; busy?: boolean; draftKey?: string }>(),
  {
    busy: false,
    draftKey: '',
  },
)
const emit = defineEmits<{
  submit: [payload: { prompt: string; files: File[] }]
  validity: [state: { ready: boolean; missingLabels: string[] }]
}>()

const values = reactive<Record<string, any>>({})
const files = reactive<Record<string, File[]>>({})
const auth = useAuthStore()
clearLegacyFormDrafts()
const MAX_MESSAGE_FILES = 3

const draftStorageKey = computed(() =>
  formDraftKey(props.draftKey ? 'config:' + props.draftKey : '', auth.user?.id),
)

/**
 * 字段结构指纹。
 *
 * <p>不能直接 watch `props.config`：生成失败时父组件会把 `agent.value` 换成新对象，
 * `agentPanelConfig` 这个 computed 跟着返回新引用，字段却一模一样；按引用重置会把
 * 用户刚填的年级/学科/课时全部清空。</p>
 */
const fieldSignature = computed(() =>
  props.config.fields.map((field) => `${field.key}:${field.type}`).join('|'),
)

function resetState() {
  const saved = readFormDraft(
    draftStorageKey.value,
    props.config.fields.filter((field) => field.type !== 'upload').map((field) => field.key),
  )
  for (const key of Object.keys(values)) delete values[key]
  for (const key of Object.keys(files)) delete files[key]
  for (const field of props.config.fields) {
    if (field.type === 'upload') continue
    // 草稿优先：结构没变时用户不该重填，失败后重发正是最需要它的时刻
    values[field.key] =
      saved[field.key] ?? field.defaultValue ?? (field.type === 'checkbox' ? false : '')
  }
}

watch(fieldSignature, resetState, { immediate: true })
watch(draftStorageKey, resetState)
watch(values, () => saveFormDraft(draftStorageKey.value, values), { deep: true })

function valueOf(field: AgentPanelField) {
  if (values[field.key] !== undefined) return values[field.key]
  return field.defaultValue ?? (field.type === 'checkbox' ? false : '')
}

function isBlank(value: unknown) {
  return value === undefined || value === null || String(value).trim() === ''
}

const canSubmit = computed(() =>
  props.config.fields.every((field) => {
    if (!field.required) return true
    if (field.type === 'upload') return (files[field.key] || []).length > 0
    return !isBlank(valueOf(field))
  }),
)

const missingRequiredLabels = computed(() =>
  props.config.fields
    .filter((field) => {
      if (!field.required) return false
      if (field.type === 'upload') return (files[field.key] || []).length === 0
      return isBlank(valueOf(field))
    })
    .map((field) => field.label),
)

watch(
  missingRequiredLabels,
  (missingLabels) => emit('validity', { ready: missingLabels.length === 0, missingLabels }),
  { immediate: true },
)

function submit() {
  if (!canSubmit.value) return
  const lines = [`请帮我完成：${props.config.title || '当前任务'}`]
  for (const field of props.config.fields) {
    const value = valueOf(field)
    if (field.type === 'checkbox') {
      lines.push(`${field.label}：${value ? '是' : '否'}`)
    } else if (!isBlank(value)) {
      lines.push(`${field.label}：${String(value).trim()}`)
    }
    const selected = files[field.key] || []
    if (selected.length) lines.push(`${field.label}：已附加 ${selected.map((file) => file.name).join('、')}`)
  }
  emit('submit', { prompt: lines.join('\n'), files: Object.values(files).flat() })
}

function chooseFiles(field: AgentPanelField, event: Event) {
  const input = event.target as HTMLInputElement
  const selected = Array.from(input.files || [])
  input.value = ''
  if (!selected.length) return

  const otherFileCount = Object.entries(files)
    .filter(([key]) => key !== field.key)
    .reduce((total, [, current]) => total + current.length, 0)
  const maxFiles = field.maxFiles || 1
  const available = Math.max(0, Math.min(maxFiles, MAX_MESSAGE_FILES - otherFileCount))
  if (selected.length > available) {
    ElMessage.warning(
      available === 0
        ? `一条任务最多上传 ${MAX_MESSAGE_FILES} 个文件`
        : `${field.label}最多还可添加 ${available} 个文件`,
    )
  }
  const accepted = selected.slice(0, available).filter((file) => {
    if (!acceptsFile(file, field.accept)) {
      ElMessage.warning(`${file.name} 的文件类型不符合要求`)
      return false
    }
    const maxBytes = file.type.startsWith('audio/') ? 25 * 1024 * 1024 : 8 * 1024 * 1024
    if (file.size > maxBytes) {
      ElMessage.warning(`${file.name} 超过 ${file.type.startsWith('audio/') ? '25MB' : '8MB'} 上限`)
      return false
    }
    return true
  })
  files[field.key] = accepted
}

function acceptsFile(file: File, accept = '') {
  const rules = accept.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
  if (!rules.length) return true
  const mime = file.type.toLowerCase()
  const name = file.name.toLowerCase()
  return rules.some((rule) => {
    if (rule.startsWith('.')) return name.endsWith(rule)
    if (rule.endsWith('/*')) return mime.startsWith(rule.slice(0, -1))
    return mime === rule
  })
}

function removeFile(field: AgentPanelField, index: number) {
  files[field.key]?.splice(index, 1)
}
</script>

<template>
  <aside v-if="config.enabled" class="agent-config-panel" :aria-label="config.title">
    <div class="agent-config-panel__head">
      <div>
        <strong>{{ config.title || '开始任务' }}</strong>
        <p v-if="config.description">{{ config.description }}</p>
      </div>
      <i :class="config.icon || 'ri-sparkling-2-line'" aria-hidden="true"></i>
    </div>

    <label v-for="field in config.fields" :key="field.key" class="agent-config-panel__field">
      <span>{{ field.label }}<b v-if="field.required">*</b></span>
      <div v-if="field.type === 'choice'" class="agent-config-panel__choices">
        <button
          v-for="option in field.options || []"
          :key="option"
          type="button"
          :class="{ active: values[field.key] === option }"
          @click="values[field.key] = option"
        >{{ option }}</button>
      </div>
      <select v-else-if="field.type === 'select'" v-model="values[field.key]">
        <option value="" disabled>请选择</option>
        <option v-for="option in field.options || []" :key="option" :value="option">{{ option }}</option>
      </select>
      <template v-else-if="field.type === 'upload'">
        <input
          :id="`agent-upload-${field.key}`"
          type="file"
          :accept="field.accept || 'image/*'"
          :multiple="(field.maxFiles || 1) > 1"
          @change="chooseFiles(field, $event)"
        />
        <div class="agent-config-panel__upload-list">
          <span v-for="(file, index) in files[field.key] || []" :key="`${file.name}-${index}`">
            {{ file.name }}
            <button type="button" @click="removeFile(field, index)">×</button>
          </span>
        </div>
      </template>
      <input
        v-else-if="field.type === 'number'"
        v-model.number="values[field.key]"
        type="number"
        :placeholder="field.placeholder"
      />
      <input
        v-else-if="field.type === 'text'"
        v-model="values[field.key]"
        type="text"
        :placeholder="field.placeholder"
      />
      <input
        v-else-if="field.type === 'checkbox'"
        v-model="values[field.key]"
        type="checkbox"
      />
      <textarea
        v-else
        v-model="values[field.key]"
        rows="4"
        :placeholder="field.placeholder || ''"
      ></textarea>
      <small v-if="field.helpText">{{ field.helpText }}</small>
    </label>

    <button type="button" :disabled="!canSubmit || busy" @click="submit">
      {{ busy ? '正在生成…' : (config.submitLabel || '发送任务') }}
      <i :class="busy ? 'ri-loader-4-line agent-config-panel__spinner' : 'ri-arrow-right-line'" aria-hidden="true"></i>
    </button>
    <small class="agent-config-panel__privacy">可以继续在右侧对话中补充要求；请不要填写身份证号、联系方式等敏感信息。</small>
  </aside>
</template>

<style scoped>
.agent-config-panel { display: flex; flex: 0 0 300px; flex-direction: column; width: 300px; padding: 18px; overflow-y: auto; border-right: 1px solid #edf2f0; background: #fff; }
.agent-config-panel__head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.agent-config-panel__head strong { color: #172b24; font-size: 16px; }
.agent-config-panel__head p, .agent-config-panel__privacy, .agent-config-panel__field small { margin: 5px 0 0; color: #84928d; font-size: 12px; line-height: 1.5; }
.agent-config-panel__head i { color: #2b77f5; font-size: 23px; }
.agent-config-panel__field { display: grid; gap: 6px; margin-top: 11px; }
.agent-config-panel__field > span { color: #53635c; font-size: 12px; }
.agent-config-panel__field b { margin-left: 3px; color: #ef4444; font-weight: 400; }
.agent-config-panel select, .agent-config-panel input:not([type='checkbox']), .agent-config-panel textarea { box-sizing: border-box; width: 100%; border: 1px solid #e2ebe6; border-radius: 8px; outline: none; background: #fbfdfc; padding: 9px 10px; color: #24352e; font-size: 13px; }
.agent-config-panel__choices { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.agent-config-panel__choices button { min-height: 34px; border: 1px solid #e2ebe6; border-radius: 7px; background: #fff; color: #53635c; font-size: 12px; cursor: pointer; }
.agent-config-panel__choices button.active { border-color: #2b77f5; background: #eef5ff; color: #2b77f5; }
.agent-config-panel__upload-list { display: flex; flex-wrap: wrap; gap: 6px; }
.agent-config-panel__upload-list span { padding: 5px 8px; border-radius: 6px; background: #f0f5f2; color: #53635c; font-size: 12px; }
.agent-config-panel__upload-list button { margin-left: 4px; border: 0; background: transparent; color: #84928d; cursor: pointer; }
.agent-config-panel textarea { resize: vertical; }
.agent-config-panel > button { display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; margin-top: 16px; border: 0; border-radius: 9px; background: #2b77f5; padding: 10px 12px; color: #fff; font-size: 13px; cursor: pointer; }
.agent-config-panel > button:disabled { background: #b9cceb; cursor: not-allowed; }
.agent-config-panel__spinner { animation: agent-config-spin 0.8s linear infinite; }
@keyframes agent-config-spin { to { transform: rotate(360deg); } }
</style>
