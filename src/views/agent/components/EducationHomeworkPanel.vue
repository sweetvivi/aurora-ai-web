<script setup lang="ts">
/**
 * AI 教育首个专用任务面板：作业批改。
 *
 * 这是教育领域的轻量任务入口，不复制电商 form_schema，也不改变通用对话协议。
 * 面板只负责把结构化字段整理成一条自然语言请求，真正发送仍走 AgentChatView 的
 * 普通智能体聊天链路；图片/附件继续从对话输入框添加。
 */
import { computed, ref } from 'vue'

const emit = defineEmits<{
  submit: [payload: { prompt: string }]
}>()

const grade = ref('')
const subject = ref('')
const taskType = ref('批改作业')
const feedbackMode = ref('指出错误与原因')
const content = ref('')

const canSubmit = computed(() => Boolean(content.value.trim()) && Boolean(grade.value) && Boolean(subject.value))

function submit() {
  if (!canSubmit.value) return
  const prompt = [
    `请帮我${taskType.value}`,
    `学段/年级：${grade.value}`,
    `学科：${subject.value}`,
    `反馈方式：${feedbackMode.value}`,
    `作业内容：${content.value.trim()}`,
  ].join('\n')
  emit('submit', { prompt })
}
</script>

<template>
  <aside class="education-homework-panel" aria-label="作业批改任务面板">
    <div class="education-panel-head">
      <div>
        <strong>开始批改</strong>
        <p>先填基本信息，再在下方对话中补充图片或说明。</p>
      </div>
      <i class="ri-graduation-cap-line" aria-hidden="true"></i>
    </div>

    <label>
      <span>年级 / 学段</span>
      <select v-model="grade">
        <option value="" disabled>请选择</option>
        <option>小学低年级</option>
        <option>小学高年级</option>
        <option>初中</option>
        <option>高中</option>
        <option>大学及以上</option>
      </select>
    </label>

    <label>
      <span>学科</span>
      <select v-model="subject">
        <option value="" disabled>请选择</option>
        <option>语文</option>
        <option>数学</option>
        <option>英语</option>
        <option>物理</option>
        <option>化学</option>
        <option>其他</option>
      </select>
    </label>

    <label>
      <span>任务</span>
      <select v-model="taskType">
        <option>批改作业</option>
        <option>讲解错题</option>
        <option>作文点评</option>
      </select>
    </label>

    <label>
      <span>反馈方式</span>
      <select v-model="feedbackMode">
        <option>指出错误与原因</option>
        <option>给分并给改进建议</option>
        <option>只给提示，不直接作答</option>
      </select>
    </label>

    <label>
      <span>题目或作答内容</span>
      <textarea v-model="content" rows="5" placeholder="可粘贴文字；图片请在下方对话框添加"></textarea>
    </label>

    <button type="button" :disabled="!canSubmit" @click="submit">
      发送批改任务
      <i class="ri-arrow-right-line" aria-hidden="true"></i>
    </button>
    <small>请使用学生昵称或代号，不要填写身份证号、联系方式等敏感信息。</small>
  </aside>
</template>

<style scoped>
.education-homework-panel {
  width: 300px;
  flex: 0 0 300px;
  padding: 18px;
  overflow-y: auto;
  background: #fff;
  border-right: 1px solid #edf2f0;
}

.education-panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 16px;
}

.education-panel-head strong {
  color: #172b24;
  font-size: 16px;
}

.education-panel-head p,
.education-homework-panel small {
  margin: 5px 0 0;
  color: #84928d;
  font-size: 12px;
  line-height: 1.5;
}

.education-panel-head i {
  color: #00b96b;
  font-size: 24px;
}

.education-homework-panel label {
  display: grid;
  gap: 6px;
  margin-top: 12px;
}

.education-homework-panel label span {
  color: #53635c;
  font-size: 12px;
}

.education-homework-panel select,
.education-homework-panel textarea {
  width: 100%;
  box-sizing: border-box;
  border: 1px solid #e2ebe6;
  border-radius: 8px;
  background: #fbfdfc;
  padding: 9px 10px;
  color: #24352e;
  font-size: 13px;
  outline: none;
}

.education-homework-panel select:focus,
.education-homework-panel textarea:focus {
  border-color: #00b96b;
  box-shadow: 0 0 0 2px rgba(0, 185, 107, 0.1);
}

.education-homework-panel textarea {
  resize: vertical;
}

.education-homework-panel > button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  width: 100%;
  margin-top: 16px;
  border: 0;
  border-radius: 9px;
  background: #00b96b;
  padding: 10px 12px;
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}

.education-homework-panel > button:disabled {
  background: #b8dcca;
  cursor: not-allowed;
}
</style>
