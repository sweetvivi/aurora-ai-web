<script setup lang="ts">
import { computed, ref } from 'vue'
import { ClipboardPaste, CloudUpload, FileText, FileType2, Loader2, PenLine, Upload, X } from 'lucide-vue-next'
import { uploadThesisMaterial, type ThesisModelOption, type UploadedFileRef } from '@/api/thesis'
import { toUserMessage } from '@/utils/backendError'
import { useAuthStore } from '@/stores/auth'
import ModelRow from './ModelRow.vue'


/**
 * 「资料输入」卡片：上传文件 / 粘贴文本
 *
 * 上传只做本地预览：文件名与大小留在前端用来回填题目，真正的附件解析属于后端文件模块
 * （`POST /api/v1/files`），这里不假装已经上传成功。
 */
const props = defineProps<{
  topic: string
  /** 生成引擎状态：与左侧表单共用同一份，所以在哪边改都能同步 */
  useModel: boolean
  modelKey: string
  modelEnabled: boolean
  models: ThesisModelOption[]
}>()

const emit = defineEmits<{
  fillTopic: [topic: string]
  pasteText: [text: string]
  'update:useModel': [value: boolean]
  'update:modelKey': [value: string]
  /** 真实上传成功后的附件引用，父级留作资料记录（本模块不做 PPT 导出） */
  uploaded: [file: UploadedFileRef]
  removed: []
}>()

const auth = useAuthStore()

const mode = ref<'upload' | 'paste'>('upload')
const fileName = ref('')
const fileSize = ref('')
const fileError = ref('')
const dragging = ref(false)
const pasted = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

const canUsePaste = computed(() => pasted.value.trim().length >= 10)

/** 上传中状态：真实请求有耗时，必须给反馈，否则用户以为点了没反应 */
const uploading = ref(false)
/** 已在后端落地的附件；null 表示还没上传或已清除 */
const uploadedFile = ref<UploadedFileRef | null>(null)

/**
 * 与后端 `app.storage.allowed-extensions` 保持一致。
 * 后端本来就支持 doc/docx/xls/xlsx（`EXTENSION_CONTENT_TYPES` 里有对应 MIME），
 * 早先前端白名单漏了 Word，导致论文场景最常用的格式反而传不上去。
 */
const ALLOWED_EXT = new Set([
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp',
  'mp4', 'webm',
  'pdf', 'txt', 'md', 'csv', 'json',
  'doc', 'docx', 'xls', 'xlsx',
])

/** 100MB 上限与后端 multipart 配置一致，超限直接在前端拦下 */
const MAX_BYTES = 100 * 1024 * 1024

/** 98 字节显示成「0 KB」会让人以为文件没传上去，小文件用字节表示 */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

async function accept(files: FileList | null) {
  const file = files?.[0]
  if (!file) return
  fileError.value = ''
  if (file.size > MAX_BYTES) {
    fileName.value = ''
    fileSize.value = ''
    fileError.value = '文件超过 100MB，请压缩后重试'
    return
  }

  const ext = (file.name.split('.').pop() || '').toLowerCase()
  if (!ALLOWED_EXT.has(ext)) {
    fileName.value = ''
    fileSize.value = ''
    fileError.value = `.${ext || '未知'} 不在支持范围内（支持 Word / PDF / TXT / MD / CSV）`
    return
  }

  if (!auth.isLoggedIn) {
    fileError.value = '上传资料需要先登录'
    return
  }

  fileName.value = file.name
  fileSize.value = formatBytes(file.size)
  // 用文件名去扩展名当题目草稿；用户随后可以改
  if (!props.topic.trim()) {
    emit('fillTopic', file.name.replace(/\.[^.]+$/, '').slice(0, 60))
  }

  uploading.value = true
  try {
    const uploaded = await uploadThesisMaterial(file)
    uploadedFile.value = uploaded
    emit('uploaded', uploaded)
  } catch (error) {
    fileError.value = toUserMessage(error, 'upload')
    fileName.value = ''
    fileSize.value = ''
    uploadedFile.value = null
  } finally {
    uploading.value = false
  }
}

function onDrop(event: DragEvent) {
  dragging.value = false
  accept(event.dataTransfer?.files ?? null)
}

function clearFile() {
  fileName.value = ''
  fileSize.value = ''
  fileError.value = ''
  uploadedFile.value = null
  emit('removed')
  if (fileInput.value) fileInput.value.value = ''
}
</script>

<template>
  <section class="thesis-card">
    <div class="thesis-card__head thesis-source__head">
      <div class="thesis-source__label">
        <PenLine :size="13" color="#475569" />
        <span>资料输入</span>
      </div>
      <div class="thesis-source__tabs">
        <button
          class="thesis-tab"
          :class="{ 'is-active': mode === 'upload' }"
          type="button"
          @click="mode = 'upload'"
        >
          <Upload :size="12" />
          上传文件
        </button>
        <button
          class="thesis-tab"
          :class="{ 'is-active': mode === 'paste' }"
          type="button"
          @click="mode = 'paste'"
        >
          <ClipboardPaste :size="12" />
          粘贴文本
        </button>
      </div>
    </div>

    <!-- 上传 -->
    <div
      v-if="mode === 'upload'"
      class="thesis-drop"
      :class="{ 'is-dragging': dragging }"
      @click="fileInput?.click()"
      @dragover.prevent="dragging = true"
      @dragleave.prevent="dragging = false"
      @drop.prevent="onDrop"
    >
      <input
        ref="fileInput"
        type="file"
        accept=".doc,.docx,.pdf,.txt,.md,.csv,.png,.jpg,.jpeg"
        style="display: none"
        @change="accept(($event.target as HTMLInputElement).files)"
      />

      <template v-if="!fileName">
        <span class="thesis-drop__ring">
          <CloudUpload :size="17" />
        </span>
        <p class="thesis-drop__title">点击或拖拽文件</p>
        <div class="thesis-drop__formats">
          <span class="thesis-source__format">
            <FileType2 :size="12" color="#3b82f6" />
            Word
          </span>
          <span class="thesis-source__format">
            <FileText :size="12" color="#ef4444" />
            PDF
          </span>
          <span class="thesis-source__format">
            <FileType2 :size="12" color="#64748b" />
            TXT / MD
          </span>
        </div>
        <p class="thesis-drop__limit">最大 100MB / 单文件</p>
      </template>

      <div v-else class="thesis-file">
        <span
          class="thesis-drop__ring"
          :style="
            uploading
              ? { color: '#2563eb', borderColor: '#dbeafe', background: '#eff6ff' }
              : { color: '#059669', borderColor: '#d1fae5', background: '#ecfdf5' }
          "
        >
          <Loader2 v-if="uploading" :size="17" class="thesis-file__spin" />
          <FileText v-else :size="17" />
        </span>
        <p class="thesis-file__name">{{ fileName }}</p>
        <p class="thesis-file__meta">
          <template v-if="uploading">{{ fileSize }} · 正在上传…</template>
          <template v-else-if="uploadedFile">
            {{ fileSize }} · 已上传（附件 #{{ uploadedFile.id }}）
          </template>
          <template v-else>{{ fileSize }} · 尚未上传</template>
        </p>
        <button class="thesis-file__remove" type="button" @click.stop="clearFile">
          <X :size="11" />
          移除
        </button>
      </div>
    </div>

    <!-- 粘贴 -->
    <div v-else>
      <textarea
        v-model="pasted"
        class="thesis-paste"
        placeholder="把论文要求、导师批注或参考材料粘贴到这里（至少 10 个字）…"
      />
      <div class="thesis-paste__foot">
        <span>{{ pasted.length }} 字</span>
        <button
          class="thesis-paste__btn"
          type="button"
          :disabled="!canUsePaste"
          @click="emit('pasteText', pasted.trim())"
        >
          用这段材料生成
        </button>
      </div>
    </div>

    <p v-if="fileError" class="thesis-source__error">{{ fileError }}</p>

    <div class="thesis-source__foot">
      <div class="thesis-source__model">
        <label class="thesis-label" style="margin-bottom: 8px">
          <span>生成引擎</span>
        </label>
        <ModelRow
          :use-model="props.useModel"
          :model-key="props.modelKey"
          :enabled="props.modelEnabled"
          :options="props.models"
          @update:use-model="(value: boolean) => emit('update:useModel', value)"
          @update:model-key="(value: string) => emit('update:modelKey', value)"
        />
      </div>
    </div>
  </section>
</template>

<style scoped>
.thesis-source__head {
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
}

.thesis-source__label {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 13.5px;
  font-weight: 600;
  color: #1e293b;
}

.thesis-source__format {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.thesis-source__engine {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  border: 1px solid var(--th-border);
  border-radius: 14px;
  background: #fff;
  padding: 10px 14px;
  font-size: 12.5px;
  font-weight: 500;
  color: #1e293b;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}

.thesis-source__engine-note {
  font-size: 10.5px;
  font-weight: 400;
  color: #94a3b8;
}

.thesis-source__error {
  margin-top: 8px;
  border-radius: 6px;
  background: #fff1f2;
  padding: 6px 10px;
  font-size: 11.5px;
  color: #e11d48;
}
</style>
