<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Check, FileText, ImageUp, LayoutTemplate, Trash2, X } from 'lucide-vue-next'
import {
  COVER_TEMPLATES,
  DEFAULT_COVER_TEMPLATE,
  UPLOAD_COVER_ID,
  isLowResolution,
  type CoverFields,
  type CoverImage,
} from '../cover-templates'
import { isCoverImageError, readCoverImage } from '../cover-upload'

/**
 * 封面选择与填写。
 *
 * 设计取舍：**不做可视化预览**，只做「模板名片 + 字段表」。
 * 真正的版面效果只有 Word 能准确呈现（字体度量、分页位置都依赖具体机器），
 * 在弹窗里画一个假的 A4 预览反而会和实际导出不一致，用户按预览调完再打开 Word 又不一样。
 * 取而代之的是把每套模板的版式用一句话说清，并让用户填完直接导出看。
 *
 * 字段值存 localStorage：同一台电脑上写给同一所学校的两篇论文，学院、专业、导师
 * 几乎完全一样。每次导出都重填一遍是最没必要的重复劳动。
 */
const props = defineProps<{
  open: boolean
  /** 用表单里的题目预填，减少一次输入 */
  topic: string
  /** 表单里的专业，作为封面「专业」字段的初值 */
  major: string
  /** 导出中的状态：打包大文档时按钮要禁用，否则会重复触发 */
  busy?: boolean
}>()

const emit = defineEmits<{
  close: []
  /** 确认导出；cover 为 null 表示用户选了「不要封面」 */
  confirm: [
    cover: { templateId: string; fields: CoverFields; image?: CoverImage | null } | null,
  ]
}>()

const STORAGE_KEY = 'thesis.cover.fields.v1'
const STORAGE_TEMPLATE = 'thesis.cover.template.v1'

const blankFields = (): CoverFields => ({
  school: '',
  college: '',
  major: '',
  title: '',
  subtitle: '',
  author: '',
  studentId: '',
  supervisor: '',
  date: '',
  degree: '本科毕业论文',
})

/** 上一次填过的封面信息，用来把自己从重复劳动里救出来。 */
function loadFields(): CoverFields {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return blankFields()
    const parsed = JSON.parse(raw) as Partial<CoverFields>
    return { ...blankFields(), ...parsed }
  } catch {
    // 存储被禁用或内容损坏时退回空白，不要让弹窗打不开
    return blankFields()
  }
}

function loadTemplate(): string {
  try {
    return localStorage.getItem(STORAGE_TEMPLATE) || DEFAULT_COVER_TEMPLATE
  } catch {
    return DEFAULT_COVER_TEMPLATE
  }
}

const fields = ref<CoverFields>(loadFields())
const templateId = ref<string>(loadTemplate())
const withCover = ref(true)

/*
 * 上传的封面图**不进 localStorage**。
 *
 * 一是体积：A4 300dpi 的 PNG base64 化之后 5MB 起步，而 localStorage 通常只有
 * 5–10MB 总额，塞一张就会让整个站点其他设置写不进去（QuotaExceededError 是抛在
 * 写入方的，用户看到的是别的功能莫名失效）。二是会话级语义：学校封面是一次性的，
 * 换一篇论文往往就换一张。文件选择框的 input 元素本身能保留选中状态，
 * 在同一次会话里重开弹窗不必重选。
 */
const image = ref<CoverImage | null>(null)
const uploadError = ref('')
const uploading = ref(false)
const fileInput = ref<HTMLInputElement | null>(null)

const isUploadMode = computed(() => templateId.value === UPLOAD_COVER_ID)
const imageLowRes = computed(() => (image.value ? isLowResolution(image.value) : false))

/** 每次打开都用表单值补上还没填过的题目与专业 —— 已填过的不覆盖。 */
watch(
  () => props.open,
  (open) => {
    if (!open) return
    if (!fields.value.title.trim()) fields.value.title = props.topic
    if (!fields.value.major.trim()) fields.value.major = props.major
    // 上次选了「本地上传」但没图（比如刷新过），退回默认模板，避免导出时没内容
    if (templateId.value === UPLOAD_COVER_ID && !image.value) {
      templateId.value = DEFAULT_COVER_TEMPLATE
    }
  },
)

const missing = computed(() => {
  const gaps: string[] = []
  if (!fields.value.school.trim()) gaps.push('学校')
  if (!fields.value.title.trim()) gaps.push('论文题目')
  if (!fields.value.author.trim()) gaps.push('作者')
  return gaps
})

const canExport = computed(() => {
  if (props.busy || uploading.value) return false
  // 上传模式下没图就没有封面内容，按钮必须禁用 —— 否则会导出一张空白封面页
  if (withCover.value && isUploadMode.value && !image.value) return false
  return true
})

function selectTemplate(id: string) {
  templateId.value = id
  uploadError.value = ''
  /*
   * 点「本地上传」但还没有图时，直接把文件选择框顶出来，少一次点击。
   *
   * 必须等一帧：`fileInput` 所在的区块是 `v-if="isUploadMode"`，此刻还没渲染，
   * `fileInput.value` 仍是 null，立刻 click 会静默失败（用户以为按钮坏了）。
   */
  if (id === UPLOAD_COVER_ID && !image.value) {
    void nextTick(() => pickFile())
  }
}

function pickFile() {
  uploadError.value = ''
  fileInput.value?.click()
}

async function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // 清空 value：否则选同一个文件不会再触发 change（用户重试时常踩）
  input.value = ''
  if (!file) return

  uploading.value = true
  try {
    const result = await readCoverImage(file)
    if (isCoverImageError(result)) {
      uploadError.value = result.message
      return
    }
    image.value = result
    templateId.value = UPLOAD_COVER_ID
  } finally {
    uploading.value = false
  }
}

function clearImage() {
  image.value = null
  uploadError.value = ''
  templateId.value = DEFAULT_COVER_TEMPLATE
}

function onConfirm() {
  if (!canExport.value) return
  if (!withCover.value) {
    // 明确记住「这次不要封面」，但不保存字段 —— 下次可能又需要
    emit('confirm', null)
    return
  }
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(fields.value))
    localStorage.setItem(STORAGE_TEMPLATE, isUploadMode.value ? DEFAULT_COVER_TEMPLATE : templateId.value)
  } catch {
    // 隐私模式下写不进去，只影响下次是否预填，不影响这次导出
  }
  emit('confirm', {
    templateId: templateId.value,
    fields: { ...fields.value },
    image: isUploadMode.value ? image.value : null,
  })
}
</script>

<template>
  <div class="cover">
    <header class="cover__head">
      <div class="cover__icon"><LayoutTemplate :size="17" /></div>
      <div>
        <h2 class="cover__title">导出前的封面设置</h2>
        <p class="cover__hint">
          国内论文交稿一般要求学校指定的封面，缺字段容易被退回。选一套版式、填好字段即可，
          导出后可在 Word 里继续改。
        </p>
      </div>
    </header>

    <label class="cover__switch">
      <input v-model="withCover" type="checkbox" />
      <span>
        插入封面页
        <em>不插入则从题名页开始，适合只是想要一份可编辑草稿的时候</em>
      </span>
    </label>

    <div v-show="withCover" class="cover__templates">
      <button
        v-for="template in COVER_TEMPLATES"
        :key="template.id"
        type="button"
        class="cover__card"
        :class="{ 'is-active': templateId === template.id }"
        @click="selectTemplate(template.id)"
      >
        <span class="cover__card-top">
          <FileText :size="13" />
          <strong>{{ template.name }}</strong>
          <Check v-if="templateId === template.id" :size="13" class="cover__card-check" />
        </span>
        <span class="cover__card-hint">{{ template.hint }}</span>
      </button>

      <!-- 第六张卡：本地上传。它不是可 build 的模板，单独画 -->
      <button
        type="button"
        class="cover__card cover__card--upload"
        :class="{ 'is-active': isUploadMode }"
        @click="selectTemplate(UPLOAD_COVER_ID)"
      >
        <span class="cover__card-top">
          <ImageUp :size="13" />
          <strong>本地上传</strong>
          <Check v-if="isUploadMode" :size="13" class="cover__card-check" />
        </span>
        <span class="cover__card-hint">
          用学校官方封面（截图或图片），整页原样贴入，四边不留白
        </span>
      </button>
    </div>

    <!-- 上传区：只在「本地上传」被选中时出现 -->
    <div v-if="withCover && isUploadMode" class="cover__upload">
      <input
        ref="fileInput"
        type="file"
        accept="image/png,image/jpeg"
        class="cover__upload-input"
        @change="onFileChange"
      />

      <template v-if="image">
        <div class="cover__upload-preview">
          <img :src="image.dataUrl" :alt="image.name" />
        </div>
        <div class="cover__upload-meta">
          <p class="cover__upload-name">{{ image.name }}</p>
          <p class="cover__upload-size">原始尺寸 {{ image.width }} × {{ image.height }} 像素</p>
        </div>
        <button class="cover__btn cover__btn--ghost" type="button" @click="clearImage">
          <Trash2 :size="13" />
          移除
        </button>
      </template>

      <button v-else class="cover__drop" type="button" :disabled="uploading" @click="pickFile">
        <ImageUp :size="22" />
        <strong>{{ uploading ? '正在读取…' : '选择封面图片' }}</strong>
        <span>支持 PNG / JPG，不超过 20MB</span>
      </button>

      <p v-if="uploadError" class="cover__upload-error">{{ uploadError }}</p>
      <p v-else-if="imageLowRes && image" class="cover__upload-warn">
        这张图只有 {{ image.width }} 像素宽，铺满 A4 打印会发虚。建议用 Word 打开学校模板、
        放大到 100% 再截图，或导出 PDF 后转成 300dpi 的图片。
      </p>
    </div>

    <div v-show="withCover && !isUploadMode" class="cover__form">
      <label class="cover__field cover__field--wide">
        <span>论文题目</span>
        <input v-model="fields.title" type="text" placeholder="与正文题名保持一致" />
      </label>
      <label class="cover__field cover__field--wide">
        <span>副标题</span>
        <input v-model="fields.subtitle" type="text" placeholder="可留空，如「——以某平台为例」" />
      </label>
      <label class="cover__field">
        <span>学校</span>
        <input v-model="fields.school" type="text" placeholder="XX大学" />
      </label>
      <label class="cover__field">
        <span>学院 / 系</span>
        <input v-model="fields.college" type="text" placeholder="计算机科学与技术学院" />
      </label>
      <label class="cover__field">
        <span>专业</span>
        <input v-model="fields.major" type="text" placeholder="软件工程" />
      </label>
      <label class="cover__field">
        <span>学位类型</span>
        <input v-model="fields.degree" type="text" placeholder="本科毕业论文" />
      </label>
      <label class="cover__field">
        <span>作者姓名</span>
        <input v-model="fields.author" type="text" placeholder="张三" />
      </label>
      <label class="cover__field">
        <span>学号</span>
        <input v-model="fields.studentId" type="text" placeholder="2022010101" />
      </label>
      <label class="cover__field">
        <span>指导教师</span>
        <input v-model="fields.supervisor" type="text" placeholder="李四 教授" />
      </label>
      <label class="cover__field">
        <span>完成时间</span>
        <input v-model="fields.date" type="text" placeholder="2026 年 6 月" />
      </label>
    </div>

    <footer class="cover__foot">
      <p v-if="withCover && isUploadMode && !image" class="cover__warn">
        请先选择一张封面图片。上传模式不需要填字段，版面完全按图片来。
      </p>
      <p v-else-if="withCover && !isUploadMode && missing.length" class="cover__warn">
        还差 {{ missing.join('、') }}：留空也能导出，但封面会缺这几行。
      </p>
      <p v-else-if="withCover && isUploadMode" class="cover__tip">
        整页按 A4 等比缩放、不裁切，四边不留页边距。图片是学校原版，不要再在 Word 里改动。
      </p>
      <p v-else class="cover__tip">
        封面页不编页码，摘要页用罗马数字，正文从 1 重新开始。
      </p>
      <div class="cover__actions">
        <button class="cover__btn" type="button" @click="emit('close')">
          <X :size="13" />
          取消
        </button>
        <button
          class="cover__btn cover__btn--primary"
          type="button"
          :disabled="!canExport"
          @click="onConfirm"
        >
          {{ props.busy ? '正在打包…' : '导出 Word' }}
        </button>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.cover {
  padding: 20px 20px 16px;
}

.cover__head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.cover__icon {
  display: flex;
  height: 32px;
  width: 32px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  border-radius: 9px;
  background: #eff6ff;
  color: #2563eb;
}

.cover__title {
  font-size: 14px;
  font-weight: 700;
  color: #0f172a;
}

.cover__hint {
  margin-top: 3px;
  font-size: 11.5px;
  line-height: 1.6;
  color: #64748b;
}

.cover__switch {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #f8fafc;
  padding: 9px 11px;
  font-size: 12px;
  font-weight: 600;
  color: #334155;
  cursor: pointer;
}

.cover__switch input {
  margin-top: 2px;
}

.cover__switch em {
  display: block;
  font-size: 10.5px;
  font-style: normal;
  font-weight: 400;
  color: #94a3b8;
}

.cover__templates {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px;
  margin-top: 12px;
}

.cover__card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #fff;
  padding: 9px 10px;
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
}

.cover__card:hover {
  border-color: #bfdbfe;
}

.cover__card.is-active {
  border-color: #2563eb;
  background: #f5f9ff;
}

.cover__card-top {
  display: flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: #334155;
}

.cover__card.is-active .cover__card-top {
  color: #1d4ed8;
}

.cover__card-check {
  margin-left: auto;
  color: #2563eb;
}

.cover__card-hint {
  font-size: 10.5px;
  line-height: 1.5;
  color: #94a3b8;
}

/* 「本地上传」卡片：与五套模板并排，但用虚线边框暗示它不是预设版式 */
.cover__card--upload {
  grid-column: span 2;
  border-style: dashed;
}

.cover__upload {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  border: 1px dashed #cbd5e1;
  border-radius: 9px;
  background: #f8fafc;
  padding: 10px;
}

.cover__upload-input {
  display: none;
}

.cover__drop {
  display: flex;
  width: 100%;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  border: 0;
  border-radius: 7px;
  background: transparent;
  padding: 14px 8px;
  font-family: inherit;
  color: #64748b;
  cursor: pointer;
}

.cover__drop strong {
  font-size: 12px;
  color: #334155;
}

.cover__drop span {
  font-size: 10.5px;
  color: #94a3b8;
}

.cover__drop:hover:not(:disabled) {
  background: #eff6ff;
  color: #2563eb;
}

.cover__drop:disabled {
  cursor: progress;
}

.cover__upload-preview {
  flex: 0 0 auto;
  border: 1px solid #e2e8f0;
  border-radius: 6px;
  background: #fff;
  padding: 3px;
  /* 封面是竖版，缩略图给个 A4 比例的框，避免把弹窗撑高 */
  width: 62px;
  height: 88px;
  overflow: hidden;
}

.cover__upload-preview img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.cover__upload-meta {
  min-width: 0;
  flex: 1;
}

.cover__upload-name {
  overflow: hidden;
  font-size: 11.5px;
  font-weight: 600;
  color: #334155;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cover__upload-size {
  margin-top: 2px;
  font-size: 10.5px;
  color: #94a3b8;
}

.cover__upload-error {
  flex-basis: 100%;
  font-size: 11px;
  line-height: 1.6;
  color: #b91c1c;
}

.cover__upload-warn {
  flex-basis: 100%;
  font-size: 11px;
  line-height: 1.6;
  color: #b45309;
}

.cover__btn--ghost {
  flex: 0 0 auto;
  padding: 6px 10px;
  font-size: 11px;
  color: #b91c1c;
  border-color: #fecaca;
}

.cover__btn--ghost:hover {
  border-color: #f87171;
  color: #991b1b;
}

.cover__form {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 10px;
  margin-top: 14px;
}

.cover__field {
  display: flex;
  flex-direction: column;
  gap: 3px;
}

.cover__field--wide {
  grid-column: span 2;
}

.cover__field span {
  font-size: 10.5px;
  font-weight: 600;
  color: #64748b;
}

.cover__field input {
  border: 1px solid #dbe3ec;
  border-radius: 7px;
  padding: 7px 9px;
  font-family: inherit;
  font-size: 12px;
  color: #0f172a;
  outline: none;
  transition: border-color 0.15s;
}

.cover__field input:focus {
  border-color: #2563eb;
}

.cover__foot {
  margin-top: 14px;
  border-top: 1px dashed #e2e8f0;
  padding-top: 10px;
}

.cover__warn {
  font-size: 11px;
  color: #b45309;
}

.cover__tip {
  font-size: 11px;
  color: #94a3b8;
}

.cover__actions {
  display: flex;
  justify-content: flex-end;
  gap: 7px;
  margin-top: 10px;
}

.cover__btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border: 1px solid #dbe3ec;
  border-radius: 8px;
  background: #fff;
  padding: 7px 13px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
}

.cover__btn:hover {
  border-color: #bfdbfe;
  color: #1d4ed8;
}

.cover__btn--primary {
  border-color: #2563eb;
  background: #2563eb;
  color: #fff;
}

.cover__btn--primary:hover {
  background: #1d4ed8;
  color: #fff;
}

.cover__btn--primary:disabled {
  border-color: #93c5fd;
  background: #93c5fd;
  cursor: not-allowed;
}
</style>