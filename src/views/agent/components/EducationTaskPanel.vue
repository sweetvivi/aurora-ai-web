<script setup lang="ts">
/**
 * AI 教育专用任务面板。
 *
 * 面板只负责收集低门槛的结构化参数，再把参数编排成一条普通聊天消息；
 * 不新增后端协议，也不把教育 UI 与电商 form_schema 混在一起。
 */
import { computed, reactive, watch } from 'vue'
import { clearLegacyFormDrafts, formDraftKey, readFormDraft, saveFormDraft } from './formDraft'
import { useAuthStore } from '@/stores/auth'

export type EducationTaskKind = 'homework' | 'quiz' | 'lesson' | 'behavior'

interface TaskField {
  key: string
  label: string
  type: 'select' | 'text' | 'textarea'
  required?: boolean
  placeholder?: string
  options?: string[]
}

const props = defineProps<{
  kind: EducationTaskKind
}>()

const emit = defineEmits<{
  submit: [payload: { prompt: string }]
}>()

const definitions: Record<EducationTaskKind, { title: string; desc: string; icon: string; fields: TaskField[] }> = {
  homework: {
    title: '开始批改',
    desc: '先填基本信息，再在下方对话中补充图片或说明。',
    icon: 'ri-edit-2-line',
    fields: [
      { key: 'grade', label: '年级 / 学段', type: 'select', required: true, options: ['小学低年级', '小学高年级', '初中', '高中', '大学及以上'] },
      { key: 'subject', label: '学科', type: 'select', required: true, options: ['语文', '数学', '英语', '物理', '化学', '其他'] },
      { key: 'taskType', label: '任务', type: 'select', options: ['批改作业', '讲解错题', '作文点评'] },
      { key: 'feedback', label: '反馈方式', type: 'select', options: ['指出错误与原因', '给分并给改进建议', '只给提示，不直接作答'] },
      { key: 'content', label: '题目或作答内容', type: 'textarea', required: true, placeholder: '可粘贴文字；图片请在下方对话框添加' },
    ],
  },
  quiz: {
    title: '生成试题',
    desc: '用几个选项确定题目范围，生成后可继续在对话中修改。',
    icon: 'ri-file-list-3-line',
    fields: [
      { key: 'grade', label: '年级 / 学段', type: 'select', required: true, options: ['小学低年级', '小学高年级', '初中', '高中', '大学及以上'] },
      { key: 'subject', label: '学科', type: 'select', required: true, options: ['语文', '数学', '英语', '物理', '化学', '生物', '历史', '地理'] },
      { key: 'questionType', label: '题型', type: 'select', options: ['选择题', '填空题', '简答题', '综合题型'] },
      { key: 'difficulty', label: '难度', type: 'select', options: ['基础', '基础 + 进阶', '综合提高'] },
      { key: 'count', label: '题目数量', type: 'select', options: ['5 题', '10 题', '15 题', '20 题'] },
      { key: 'knowledge', label: '知识点 / 教材范围', type: 'textarea', required: true, placeholder: '例如：初中数学一次函数，北师大版八年级上册' },
      { key: 'output', label: '输出内容', type: 'select', options: ['题目 + 答案', '题目 + 答案 + 解析'] },
    ],
  },
  lesson: {
    title: '设计教案',
    desc: '生成可执行的课堂结构，完成后可以继续让智能体细化活动和练习。',
    icon: 'ri-book-open-line',
    fields: [
      { key: 'grade', label: '年级 / 学段', type: 'select', required: true, options: ['小学低年级', '小学高年级', '初中', '高中', '大学及以上'] },
      { key: 'subject', label: '学科', type: 'select', required: true, options: ['语文', '数学', '英语', '物理', '化学', '生物', '历史', '地理', '美术', '音乐'] },
      { key: 'topic', label: '课题', type: 'text', required: true, placeholder: '例如：八年级物理 · 浮力' },
      { key: 'duration', label: '课时', type: 'select', options: ['20 分钟', '40 分钟', '45 分钟', '90 分钟'] },
      { key: 'lessonType', label: '课型', type: 'select', options: ['新授课', '复习课', '实验课', '活动课', '公开课'] },
      { key: 'goals', label: '教学目标或学生基础', type: 'textarea', placeholder: '可选：补充希望达成的目标、班级基础和教学限制' },
    ],
  },
  behavior: {
    title: '分析学生行为',
    desc: '只记录可观察事实，帮助梳理可能原因和低风险支持方案。',
    icon: 'ri-user-search-line',
    fields: [
      { key: 'role', label: '你的身份', type: 'select', options: ['教师', '家长', '辅导员', '其他教育工作者'] },
      { key: 'stage', label: '学生学段', type: 'select', required: true, options: ['幼儿园', '小学', '初中', '高中', '大学及以上'] },
      { key: 'scene', label: '发生场景', type: 'select', options: ['课堂活动', '作业完成', '小组合作', '家庭沟通', '同伴交往', '其他'] },
      { key: 'focus', label: '观察重点', type: 'select', options: ['课堂参与', '作业习惯', '同伴沟通', '情绪变化', '专注与拖延', '其他'] },
      { key: 'behavior', label: '可观察行为', type: 'textarea', required: true, placeholder: '请描述发生了什么、频率和持续时间，不要填写真实姓名或联系方式' },
      { key: 'horizon', label: '建议周期', type: 'select', options: ['今天先做什么', '一周观察计划', '一个月跟踪计划'] },
    ],
  },
}

const config = computed(() => definitions[props.kind])
const values = reactive<Record<string, string>>({})
const auth = useAuthStore()
clearLegacyFormDrafts()

const draftStorageKey = computed(() => formDraftKey('education:' + props.kind, auth.user?.id))
const fieldSignature = computed(() => config.value.fields.map((field) => field.key).join('|'))

/** 面板切任务类型或被重建时，按类型恢复上次填写的参数（刷新页面也不丢）。 */
function restoreFromDraft() {
  const saved = readFormDraft(
    draftStorageKey.value,
    config.value.fields.map((field) => field.key),
  )
  for (const key of Object.keys(values)) delete values[key]
  for (const field of config.value.fields) {
    const value = saved[field.key]
    values[field.key] = value === undefined || value === null ? '' : String(value)
  }
}

watch(fieldSignature, restoreFromDraft, { immediate: true })
watch(draftStorageKey, restoreFromDraft)
watch(values, () => saveFormDraft(draftStorageKey.value, values), { deep: true })

function canSubmitField(field: TaskField): boolean {
  return !field.required || Boolean(values[field.key]?.trim())
}

const canSubmit = computed(() => config.value.fields.every(canSubmitField))

function submit() {
  if (!canSubmit.value) return
  const lines = [`请帮我完成：${config.value.title}`]
  for (const field of config.value.fields) {
    const value = values[field.key]?.trim()
    if (value) lines.push(`${field.label}：${value}`)
  }
  emit('submit', { prompt: lines.join('\n') })
}
</script>

<template>
  <aside class="education-task-panel" :aria-label="config.title">
    <div class="education-task-head">
      <div>
        <strong>{{ config.title }}</strong>
        <p>{{ config.desc }}</p>
      </div>
      <i :class="config.icon" aria-hidden="true"></i>
    </div>

    <label v-for="field in config.fields" :key="field.key">
      <span>{{ field.label }}<b v-if="field.required">*</b></span>
      <select
        v-if="field.type === 'select'"
        v-model="values[field.key]"
      >
        <option value="" disabled>请选择</option>
        <option v-for="option in field.options" :key="option" :value="option">{{ option }}</option>
      </select>
      <input
        v-else-if="field.type === 'text'"
        v-model="values[field.key]"
        type="text"
        :placeholder="field.placeholder"
      />
      <textarea
        v-else
        v-model="values[field.key]"
        rows="4"
        :placeholder="field.placeholder"
      ></textarea>
    </label>

    <button type="button" :disabled="!canSubmit" @click="submit">
      发送任务
      <i class="ri-arrow-right-line" aria-hidden="true"></i>
    </button>
    <small>可以继续在右侧对话中补充要求；请不要填写身份证号、联系方式等敏感信息。</small>
  </aside>
</template>

<style scoped>
.education-task-panel {
  display: flex;
  flex: 0 0 300px;
  flex-direction: column;
  width: 300px;
  padding: 18px;
  overflow-y: auto;
  border-right: 1px solid #edf2f0;
  background: #fff;
}

.education-task-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 14px;
}

.education-task-head strong {
  color: #172b24;
  font-size: 16px;
}

.education-task-head p,
.education-task-panel small {
  margin: 5px 0 0;
  color: #84928d;
  font-size: 12px;
  line-height: 1.5;
}

.education-task-head i {
  color: #2b77f5;
  font-size: 23px;
}

.education-task-panel label {
  display: grid;
  gap: 6px;
  margin-top: 11px;
}

.education-task-panel label span {
  color: #53635c;
  font-size: 12px;
}

.education-task-panel label b {
  margin-left: 3px;
  color: #ef4444;
  font-weight: 400;
}

.education-task-panel select,
.education-task-panel input,
.education-task-panel textarea {
  box-sizing: border-box;
  width: 100%;
  border: 1px solid #e2ebe6;
  border-radius: 8px;
  outline: none;
  background: #fbfdfc;
  padding: 9px 10px;
  color: #24352e;
  font-size: 13px;
}

.education-task-panel select:focus,
.education-task-panel input:focus,
.education-task-panel textarea:focus {
  border-color: #2b77f5;
  box-shadow: 0 0 0 2px rgba(43, 119, 245, 0.1);
}

.education-task-panel textarea {
  resize: vertical;
}

.education-task-panel > button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  margin-top: 16px;
  border: 0;
  border-radius: 9px;
  background: #2b77f5;
  padding: 10px 12px;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}

.education-task-panel > button:disabled {
  background: #b9cceb;
  cursor: not-allowed;
}
</style>
