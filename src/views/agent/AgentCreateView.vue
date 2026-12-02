<script setup lang="ts">
/**
 * 创建智能体页（/super-agent/create）
 *
 * - 本地操作栏：返回、头像、名称/简介、发布；
 * - 左侧配置智能体表单；
 * - 右侧调试和预览。
 *
 * 发布调用用户侧创建接口，后端会强制保存为当前账号的私有草稿，避免用户伪造
 * 官方身份、公开范围或发布状态。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { createAgent } from '@/api/agent'
import { fetchCommerceCatalog } from '@/api/commerce'
import type { CommerceCategory, CommerceTool } from '@/views/e-commerce/data'
import { useLoginGate } from '@/composables/useLoginGate'
import { useMessage } from '@/composables/useMessage'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'
import AppTopBar from '@/components/layout/AppTopBar.vue'

const DEFAULT_AVATAR = '/nav-icons/agent-avatar.png'
const PREVIEW_EMPTY_ICON = '/brand/current-site-logo.png'

const ABILITY_OPTIONS = [
  { value: 'generate_image', label: 'AI绘画' },
  { value: 'run_commerce_tool', label: '电商图像工具' },
] as const

const TAG_OPTIONS = [
  '效率工具',
  '内容创作',
  '编程开发',
  '学习教育',
  '数据分析',
  '生活助手',
  '图像视频',
  '办公协作',
] as const

const router = useRouter()
const message = useMessage()
const { requireLogin } = useLoginGate()

const globalSearch = ref('')
const form = reactive({
  name: '',
  description: '',
  systemPrompt: '',
  prologue: '',
  question: '',
  dialogMode: 'common' as 'common' | 'custom',
  agentKind: 'general' as 'general' | 'commerce',
})

const panelOpen = reactive({
  basic: true,
  ui: false,
  chat: false,
})

const selectedTags = ref<string[]>([])
const tagMenuOpen = ref(false)
const selectedAbilities = ref<string[]>([])
const publishing = ref(false)
const commerceCategories = ref<CommerceCategory[]>([])
const commerceLoading = ref(false)
const commerceError = ref('')
const selectedCommerceToolKey = ref('')

const avatarInput = ref<HTMLInputElement | null>(null)
const avatarPreview = ref('')
const referenceInput = ref<HTMLInputElement | null>(null)
const references = ref<{ id: number; name: string; url: string; kind: 'image' | 'video' }[]>([])
let referenceSeq = 0

const nameCount = computed(() => form.name.length)
const descriptionCount = computed(() => form.description.length)
const canPublish = computed(
  () =>
    Boolean(form.name.trim()) &&
    Boolean(form.description.trim()) &&
    Boolean(form.systemPrompt.trim()) &&
    (form.agentKind === 'general' || Boolean(selectedCommerceToolKey.value)),
)
const previewReady = computed(() => canPublish.value)
const previewDescription = computed(() => form.description.trim() || '暂无描述')
const commerceTools = computed<CommerceTool[]>(() =>
  commerceCategories.value.flatMap((category) => category.items),
)
const selectedCommerceTool = computed(() =>
  commerceTools.value.find((tool) => tool.value === selectedCommerceToolKey.value),
)

function goBack() {
  void router.push({ name: 'SuperAgent' })
}

function togglePanel(key: keyof typeof panelOpen) {
  panelOpen[key] = !panelOpen[key]
}

function chooseAgentKind(kind: 'general' | 'commerce') {
  form.agentKind = kind
  if (kind === 'general') selectedCommerceToolKey.value = ''
  if (kind === 'commerce') panelOpen.ui = true
}

async function loadCommerceTools() {
  commerceLoading.value = true
  commerceError.value = ''
  try {
    commerceCategories.value = await fetchCommerceCatalog()
  } catch (error) {
    commerceCategories.value = []
    commerceError.value = toUserMessage(error, 'load')
  } finally {
    commerceLoading.value = false
  }
}

function pickAvatar() {
  if (!requireLogin()) return
  avatarInput.value?.click()
}

function onAvatarChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (avatarPreview.value) URL.revokeObjectURL(avatarPreview.value)
  avatarPreview.value = URL.createObjectURL(file)
  input.value = ''
}

function toggleTag(tag: string) {
  selectedTags.value = selectedTags.value.includes(tag)
    ? selectedTags.value.filter((item) => item !== tag)
    : [...selectedTags.value, tag]
}

function removeTag(tag: string) {
  selectedTags.value = selectedTags.value.filter((item) => item !== tag)
}

function closeTagMenu(event: FocusEvent) {
  const container = event.currentTarget as HTMLElement
  const next = event.relatedTarget as Node | null
  if (next && container.contains(next)) return
  tagMenuOpen.value = false
}

function toggleAbility(value: string) {
  selectedAbilities.value = selectedAbilities.value.includes(value)
    ? selectedAbilities.value.filter((item) => item !== value)
    : [...selectedAbilities.value, value]
}

function pickReferences() {
  if (!requireLogin()) return
  referenceInput.value?.click()
}

function onReferencesChange(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  for (const file of files) {
    if (references.value.length >= 8) break
    const kind = file.type.startsWith('video/') ? 'video' : 'image'
    references.value.push({
      id: ++referenceSeq,
      name: file.name,
      url: URL.createObjectURL(file),
      kind,
    })
  }
  input.value = ''
  if (files.length && references.value.length >= 8) {
    message.info('最多上传8个参考示例')
  }
}

function removeReference(id: number) {
  const index = references.value.findIndex((item) => item.id === id)
  if (index === -1) return
  URL.revokeObjectURL(references.value[index]!.url)
  references.value.splice(index, 1)
}

async function publish() {
  if (!requireLogin()) return
  if (!canPublish.value || publishing.value) return
  publishing.value = true
  try {
    const created = await createAgent({
      name: form.name.trim(),
      description: form.description.trim(),
      iconUrl: DEFAULT_AVATAR,
      systemPrompt: form.systemPrompt.trim(),
      chatPrologue: form.prologue.trim() || undefined,
      uiType: 1,
      tags: [...selectedTags.value],
      abilityKeys: [...selectedAbilities.value],
      questions: form.question.trim() ? [form.question.trim()] : [],
      linkedToolKey:
        form.agentKind === 'commerce' ? selectedCommerceToolKey.value || undefined : undefined,
    })
    message.success('智能体创建成功，已保存到「我创建的」')
    if (avatarPreview.value || references.value.length) {
      message.info('自定义头像和参考示例暂未保存，本次使用默认头像创建')
    }
    await router.replace({ name: 'SuperAgentChat', params: { agentId: created.id } })
  } catch (error) {
    message.error(toUserFacingError(error, '智能体创建失败'))
  } finally {
    publishing.value = false
  }
}

onBeforeUnmount(() => {
  if (avatarPreview.value) URL.revokeObjectURL(avatarPreview.value)
  for (const item of references.value) URL.revokeObjectURL(item.url)
})

onMounted(() => {
  void loadCommerceTools()
})
</script>

<template>
  <div class="agent-create-page">
    <!-- 顶栏：全站统一实现（搜索框内建全局工具检索） -->
    <AppTopBar v-model:search="globalSearch" />

    <header class="create-actionbar">
      <div class="create-actionbar__left">
        <button class="back-button" type="button" title="返回" @click="goBack">
          <i class="ri-arrow-left-s-line"></i>
        </button>

        <button class="creator-avatar" type="button" title="更换头像" @click="pickAvatar">
          <img :src="avatarPreview || DEFAULT_AVATAR" alt="智能体头像" />
          <span class="creator-avatar__edit">
            <i class="ri-pencil-line"></i>
          </span>
        </button>
        <input
          ref="avatarInput"
          class="sr-only"
          type="file"
          accept="image/png,image/jpeg,image/webp"
          @change="onAvatarChange"
        />

        <div class="creator-meta">
          <span class="creator-name">{{ form.name.trim() || '未命名' }}</span>
          <span class="creator-desc">{{ previewDescription }}</span>
        </div>
      </div>

      <button
        class="publish-button"
        type="button"
        :disabled="!canPublish || publishing"
        @click="publish"
      >
        <span v-if="publishing" class="app-loading-spinner app-loading-spinner--small"></span>
        <i v-else class="ri-send-plane-line"></i>
        <span>{{ publishing ? '创建中...' : '创建' }}</span>
      </button>
    </header>

    <div class="create-workspace">
      <section class="config-panel">
        <div class="config-panel__header">
          <h1>配置智能体</h1>
        </div>

        <div class="config-panel__scroll">
          <div class="panel-stack">
            <section class="config-group">
              <div class="config-head is-required">
                <i class="ri-user-settings-line"></i>
                <span class="required-mark">*</span>
                <span>基本配置信息 (必填)</span>
              </div>

              <div class="config-body basic-body">
                <button class="config-avatar" type="button" title="更换头像" @click="pickAvatar">
                  <img :src="avatarPreview || DEFAULT_AVATAR" alt="智能体头像" />
                  <span class="config-avatar__edit">
                    <i class="ri-pencil-line"></i>
                  </span>
                </button>

                <div class="form-field">
                  <label class="field-label is-required" for="agent-name">名称</label>
                  <div class="input-shell">
                    <input
                      id="agent-name"
                      v-model="form.name"
                      maxlength="20"
                      placeholder="请输入您的工具名称"
                    />
                    <span class="input-counter">{{ nameCount }} / 20</span>
                  </div>
                </div>

                <div class="form-field">
                  <label class="field-label is-required" for="agent-description">简介</label>
                  <div class="input-shell">
                    <input
                      id="agent-description"
                      v-model="form.description"
                      maxlength="100"
                      placeholder="一句话介绍您的工具"
                    />
                    <span class="input-counter">{{ descriptionCount }} / 100</span>
                  </div>
                </div>

                <div class="form-field">
                  <label class="field-label is-required" for="agent-prompt">配置信息</label>
                  <textarea
                    id="agent-prompt"
                    v-model="form.systemPrompt"
                    rows="6"
                    placeholder="请详细描述你的工具设定，例如：&#10;工具特点，说明ta的能力、希望ta完成的工作或目标，ta的作用&#10;工具身份，描述ta的角色、和用户交互形式，需要规避的异常行为&#10;工具行为，指定ta的行为特点、性格或个性化回复用户的方式"
                  ></textarea>
                </div>

                <div class="form-field">
                  <label class="field-label" for="agent-tags">标签</label>
                  <div class="tag-select" @focusout="closeTagMenu">
                    <button
                      id="agent-tags"
                      class="tag-select__control"
                      type="button"
                      :class="{ open: tagMenuOpen }"
                      @click="tagMenuOpen = !tagMenuOpen"
                    >
                      <span v-if="!selectedTags.length" class="tag-placeholder">请选择标签</span>
                      <span v-else class="tag-values">
                        <span
                          v-for="tag in selectedTags"
                          :key="tag"
                          class="tag-chip"
                          @click.stop="removeTag(tag)"
                        >
                          {{ tag }}
                          <i class="ri-close-line"></i>
                        </span>
                      </span>
                      <i
                        class="ri-arrow-down-s-line tag-select__chevron"
                        :class="{ open: tagMenuOpen }"
                      ></i>
                    </button>

                    <div v-if="tagMenuOpen" class="tag-menu">
                      <button
                        v-for="tag in TAG_OPTIONS"
                        :key="tag"
                        type="button"
                        :class="{ selected: selectedTags.includes(tag) }"
                        @click="toggleTag(tag)"
                      >
                        <span>{{ tag }}</span>
                        <i
                          :class="selectedTags.includes(tag) ? 'ri-check-line' : 'ri-add-line'"
                        ></i>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section class="config-group">
              <button class="config-head" type="button" @click="togglePanel('ui')">
                <i class="ri-layout-masonry-line"></i>
                <span>界面定制</span>
                <i
                  class="ri-arrow-right-s-line config-head__chevron"
                  :class="{ open: panelOpen.ui }"
                ></i>
              </button>

              <div v-show="panelOpen.ui" class="config-body">
                <div class="mode-heading">
                  <span>智能体类型</span>
                  <i
                    class="ri-question-line"
                    title="通用助手不绑定电商表单；电商特化助手会带一个专用工具入口"
                  ></i>
                </div>
                <div class="agent-kind-grid">
                  <button
                    type="button"
                    class="agent-kind-card"
                    :class="{ selected: form.agentKind === 'general' }"
                    @click="chooseAgentKind('general')"
                  >
                    <i class="ri-chat-3-line"></i>
                    <span>通用助手</span>
                    <small>普通对话、模型和工具能力</small>
                  </button>
                  <button
                    type="button"
                    class="agent-kind-card"
                    :class="{ selected: form.agentKind === 'commerce' }"
                    @click="chooseAgentKind('commerce')"
                  >
                    <i class="ri-shopping-bag-3-line"></i>
                    <span>电商特化助手</span>
                    <small>自然语言 + 一个专用电商表单</small>
                  </button>
                </div>
                <div v-if="form.agentKind === 'commerce'" class="commerce-binding">
                  <div class="field-heading">
                    <span>绑定电商工具</span>
                    <span class="field-hint">工具表单由电商工具目录维护</span>
                  </div>
                  <select v-model="selectedCommerceToolKey" :disabled="commerceLoading">
                    <option value="">
                      {{ commerceLoading ? '正在加载工具…' : '请选择一个电商工具' }}
                    </option>
                    <optgroup
                      v-for="category in commerceCategories"
                      :key="category.label"
                      :label="category.label"
                    >
                      <option v-for="tool in category.items" :key="tool.value" :value="tool.value">
                        {{ tool.label }}
                      </option>
                    </optgroup>
                  </select>
                  <p v-if="commerceError" class="mode-notice">
                    <i class="ri-error-warning-line"></i>{{ commerceError }}
                  </p>
                  <p v-else-if="selectedCommerceTool" class="binding-description">
                    {{ selectedCommerceTool.description || '进入聊天后会显示该工具的专用表单。' }}
                  </p>
                </div>
                <div class="mode-heading">
                  <span>对话模式</span>
                  <i class="ri-question-line" title="选择智能体的默认对话界面"></i>
                </div>
                <div class="radio-row">
                  <label class="radio-item">
                    <input v-model="form.dialogMode" type="radio" value="common" />
                    <span>普通对话模式</span>
                  </label>
                  <label class="radio-item">
                    <input v-model="form.dialogMode" type="radio" value="custom" disabled />
                    <span>通用自定义 UI 组件（规划中）</span>
                  </label>
                </div>
              </div>
            </section>

            <section class="config-group">
              <button class="config-head" type="button" @click="togglePanel('chat')">
                <i class="ri-chat-3-line"></i>
                <span>对话配置</span>
                <i
                  class="ri-arrow-right-s-line config-head__chevron"
                  :class="{ open: panelOpen.chat }"
                ></i>
              </button>

              <div v-show="panelOpen.chat" class="config-body chat-body">
                <p v-if="form.dialogMode === 'custom'" class="mode-notice">
                  <i class="ri-information-line"></i>
                  <span
                    >对话模式已选择定制UI组件，对话配置中开场白及预置问题项已被替换为定制UI内容</span
                  >
                </p>

                <div class="form-field compact-field">
                  <div class="field-heading">
                    <span>开场白</span>
                    <button type="button" class="text-action">复杂开场白定制</button>
                  </div>
                  <input
                    v-model="form.prologue"
                    placeholder="以智能体的身份,跟你的用户打招呼吧,如:你好"
                  />
                </div>

                <div class="form-field compact-field">
                  <div class="field-heading">
                    <span>预置问题</span>
                    <span class="field-hint">每个问题最多50个字</span>
                  </div>
                  <input v-model="form.question" maxlength="50" placeholder="请输入问题" />
                </div>

                <div class="form-field compact-field">
                  <div class="field-heading">
                    <span>参考示例</span>
                    <span class="field-hint">最多上传8个参考示例</span>
                  </div>
                  <div class="reference-grid">
                    <div
                      v-for="item in references"
                      :key="item.id"
                      class="reference-card"
                      :title="item.name"
                    >
                      <img v-if="item.kind === 'image'" :src="item.url" :alt="item.name" />
                      <i v-else class="ri-video-line"></i>
                      <button type="button" title="移除" @click="removeReference(item.id)">
                        <i class="ri-close-line"></i>
                      </button>
                    </div>

                    <button
                      v-if="references.length < 8"
                      class="reference-upload"
                      type="button"
                      @click="pickReferences"
                    >
                      <i class="ri-add-line"></i>
                      <span>上传</span>
                    </button>
                    <input
                      ref="referenceInput"
                      class="sr-only"
                      type="file"
                      multiple
                      accept=".jpg,.png,.jpeg,.mp4"
                      @change="onReferencesChange"
                    />
                  </div>
                </div>

                <div class="ability-field">
                  <span class="ability-title">模块能力</span>
                  <div class="ability-grid">
                    <label
                      v-for="ability in ABILITY_OPTIONS"
                      :key="ability.value"
                      class="ability-item"
                    >
                      <input
                        type="checkbox"
                        :checked="selectedAbilities.includes(ability.value)"
                        @change="toggleAbility(ability.value)"
                      />
                      <span>{{ ability.label }}</span>
                    </label>
                  </div>
                </div>
              </div>
            </section>

            <div class="config-head pending-head">
              <i class="ri-sparkling-2-line"></i>
              <span>能力配置</span>
              <span class="pending-badge">待开放</span>
            </div>

            <div class="config-head pending-head">
              <i class="ri-book-2-line"></i>
              <span>知识库配置</span>
              <span class="pending-badge">待开放</span>
            </div>
          </div>
        </div>
      </section>

      <section class="preview-panel">
        <div class="preview-panel__header">
          <h2>调试和预览</h2>
        </div>

        <div class="preview-panel__content">
          <div v-if="!previewReady" class="preview-empty">
            <img :src="PREVIEW_EMPTY_ICON" alt="" />
            <span>请在左侧输入配置信息，描述你想要的应用</span>
          </div>

          <div v-else class="preview-ready">
            <div class="preview-app-card">
              <div class="preview-app-head">
                <img :src="avatarPreview || DEFAULT_AVATAR" alt="" />
                <div>
                  <strong>{{ form.name }}</strong>
                  <span>{{ form.description }}</span>
                </div>
              </div>
              <p>{{ form.prologue || `你好，我是${form.name}，有什么可以帮你的？` }}</p>
              <div v-if="selectedTags.length" class="preview-tags">
                <span v-for="tag in selectedTags" :key="tag">{{ tag }}</span>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.agent-create-page {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  overflow: hidden;
  background: #fff;
  color: #333;
  font-size: 14px;
}

.create-actionbar {
  display: flex;
  flex: 0 0 80px;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 0 40px;
  border-bottom: 1px solid #eef0f3;
  background: #fff;
}

.create-actionbar__left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.back-button {
  display: inline-flex;
  flex: 0 0 36px;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #111827;
  font-size: 25px;
  cursor: pointer;
  transition: background 0.16s ease;
}

.back-button:hover {
  background: #f5f7fa;
}

.creator-avatar {
  position: relative;
  flex: 0 0 50px;
  width: 50px;
  height: 50px;
  overflow: visible;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #f1f5f9;
  cursor: pointer;
}

.creator-avatar > img {
  display: block;
  width: 50px;
  height: 50px;
  border-radius: 50%;
  object-fit: cover;
}

.creator-avatar__edit,
.config-avatar__edit {
  position: absolute;
  right: -2px;
  bottom: -2px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 2px solid #fff;
  border-radius: 50%;
  background: #1676fd;
  color: #fff;
  font-size: 12px;
  box-sizing: border-box;
}

.creator-meta {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.creator-name {
  overflow: hidden;
  color: #333;
  font-size: 18px;
  font-weight: 700;
  line-height: 28px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.creator-desc {
  overflow: hidden;
  max-width: 460px;
  color: #6b7280;
  font-size: 14px;
  line-height: 20px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.publish-button {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 88px;
  height: 40px;
  padding: 0 18px;
  border: 1px solid #d9d9d9;
  border-radius: 6px;
  background: #fff;
  color: #333;
  font-size: 14px;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background 0.16s ease,
    color 0.16s ease;
}

.publish-button:not(:disabled):hover {
  border-color: #00b96b;
  background: #00b96b;
  color: #fff;
}

.publish-button:disabled {
  background: #fafafa;
  color: #b8bec8;
  cursor: not-allowed;
}

.create-workspace {
  display: flex;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}

.config-panel,
.preview-panel {
  display: flex;
  flex: 1 1 50%;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

.config-panel {
  border-right: 1px solid #eef0f3;
}

.config-panel__header,
.preview-panel__header {
  display: flex;
  flex: 0 0 64px;
  align-items: flex-start;
  padding: 16px 40px 16px;
  box-sizing: border-box;
}

.preview-panel__header {
  border-bottom: 1px solid #eef0f3;
}

.config-panel__header h1,
.preview-panel__header h2 {
  margin: 0;
  color: #333;
  font-size: 24px;
  font-weight: 700;
  line-height: 32px;
}

.config-panel__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 0 40px 40px;
}

.panel-stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.config-group {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.config-head {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  min-height: 49px;
  padding: 12px;
  border: 0;
  border-radius: 6px;
  background: #f3f4f6;
  color: #333;
  font-size: 16px;
  font-weight: 700;
  line-height: 25px;
  text-align: left;
  box-sizing: border-box;
}

button.config-head {
  cursor: pointer;
}

button.config-head:hover {
  background: #edf0f4;
}

.config-head > i:first-child {
  flex: 0 0 auto;
  font-size: 17px;
  font-weight: 400;
}

.config-head.is-required {
  cursor: default;
}

.required-mark {
  color: #ff4d4f;
  font-family: SimSun, sans-serif;
  font-weight: 400;
}

.config-head__chevron {
  margin-left: auto;
  color: #111827;
  font-size: 20px;
  font-weight: 400;
  transition: transform 0.2s ease;
}

.config-head__chevron.open {
  transform: rotate(90deg);
}

.config-body {
  display: flex;
  flex-direction: column;
  gap: 20px;
  padding: 6px 0 4px;
}

.basic-body {
  gap: 22px;
}

.config-avatar {
  position: relative;
  align-self: flex-start;
  width: 72px;
  height: 72px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: #eef2f7;
  cursor: pointer;
}

.config-avatar > img {
  display: block;
  width: 72px;
  height: 72px;
  border-radius: 50%;
  object-fit: cover;
}

.form-field {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.field-label {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: #111827;
  font-size: 14px;
  font-weight: 600;
  line-height: 20px;
}

.field-label.is-required::before {
  color: #ff4d4f;
  content: '*';
}

.input-shell {
  position: relative;
  display: flex;
  align-items: center;
}

.input-shell input,
.form-field > input,
.form-field textarea {
  width: 100%;
  border: 1px solid #d9d9d9;
  border-radius: 6px;
  background: #fff;
  color: rgba(0, 0, 0, 0.88);
  font: inherit;
  outline: 0;
  box-sizing: border-box;
  transition:
    border-color 0.16s ease,
    box-shadow 0.16s ease;
}

.input-shell input,
.form-field > input {
  height: 40px;
  padding: 0 62px 0 11px;
}

.form-field textarea {
  min-height: 142px;
  padding: 4px 11px;
  line-height: 22px;
  resize: vertical;
}

.input-shell input:focus,
.form-field > input:focus,
.form-field textarea:focus,
.tag-select__control.open {
  border-color: #1677ff;
  box-shadow: 0 0 0 2px rgb(22 119 255 / 10%);
}

.input-shell input::placeholder,
.form-field > input::placeholder,
.form-field textarea::placeholder {
  color: #b8bec8;
}

.input-counter {
  position: absolute;
  right: 11px;
  color: #8c96a5;
  font-size: 13px;
  pointer-events: none;
}

.tag-select {
  position: relative;
}

.tag-select__control {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 40px;
  padding: 5px 34px 5px 11px;
  border: 1px solid #d9d9d9;
  border-radius: 6px;
  background: #fff;
  color: #333;
  text-align: left;
  cursor: pointer;
  box-sizing: border-box;
}

.tag-placeholder {
  color: #b8bec8;
}

.tag-values {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
}

.tag-chip {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 2px 7px;
  border-radius: 4px;
  background: #eef5fe;
  color: #1677ff;
  font-size: 12px;
}

.tag-chip i {
  font-size: 12px;
}

.tag-select__chevron {
  position: absolute;
  right: 11px;
  color: #a3abb7;
  font-size: 18px;
  transition: transform 0.16s ease;
}

.tag-select__chevron.open {
  transform: rotate(180deg);
}

.tag-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  left: 0;
  z-index: 20;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 4px;
  padding: 7px;
  border: 1px solid #e5e7eb;
  border-radius: 8px;
  background: #fff;
  box-shadow: 0 12px 28px rgb(15 23 42 / 12%);
}

.tag-menu button {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 9px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #475569;
  font-size: 13px;
  text-align: left;
  cursor: pointer;
}

.tag-menu button:hover,
.tag-menu button.selected {
  background: #eff6ff;
  color: #1677ff;
}

.mode-heading {
  display: flex;
  align-items: center;
  gap: 6px;
  color: #111827;
  font-size: 16px;
  font-weight: 700;
}

.mode-heading i {
  color: #9ca3af;
  font-weight: 400;
}

.agent-kind-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.agent-kind-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 6px;
  min-height: 104px;
  padding: 14px;
  border: 1px solid #e5e7eb;
  border-radius: 10px;
  background: #fff;
  color: #334155;
  text-align: left;
  cursor: pointer;
  transition:
    border-color 0.16s ease,
    background 0.16s ease,
    box-shadow 0.16s ease;
}

.agent-kind-card:hover {
  border-color: #93c5fd;
  background: #f8fbff;
}

.agent-kind-card.selected {
  border-color: #1677ff;
  background: #eff6ff;
  box-shadow: 0 0 0 2px rgb(22 119 255 / 10%);
  color: #1456b8;
}

.agent-kind-card > i {
  color: #64748b;
  font-size: 20px;
}

.agent-kind-card.selected > i {
  color: #1677ff;
}

.agent-kind-card > span {
  color: #111827;
  font-size: 14px;
  font-weight: 700;
}

.agent-kind-card > small {
  color: #64748b;
  font-size: 12px;
  line-height: 18px;
}

.commerce-binding {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border: 1px solid #dbeafe;
  border-radius: 10px;
  background: #f8fbff;
}

.commerce-binding select {
  width: 100%;
  height: 40px;
  padding: 0 34px 0 11px;
  border: 1px solid #bfdbfe;
  border-radius: 6px;
  background: #fff;
  color: #1f2937;
  font: inherit;
  outline: 0;
}

.commerce-binding select:focus {
  border-color: #1677ff;
  box-shadow: 0 0 0 2px rgb(22 119 255 / 10%);
}

.commerce-binding select:disabled {
  background: #f8fafc;
  color: #94a3b8;
}

.binding-description {
  margin: 0;
  color: #64748b;
  font-size: 12px;
  line-height: 18px;
}

.radio-row {
  display: flex;
  flex-wrap: wrap;
  gap: 22px;
  margin-top: -8px;
}

.radio-item {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  color: #333;
  font-size: 14px;
  cursor: pointer;
}

.radio-item input {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: #1677ff;
}

.chat-body {
  gap: 18px;
}

.mode-notice {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  color: #374151;
  font-size: 14px;
  line-height: 22px;
}

.mode-notice i {
  flex: 0 0 auto;
  margin-top: 2px;
  color: #6b7280;
}

.compact-field {
  gap: 7px;
}

.field-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  color: #111827;
  font-size: 14px;
  font-weight: 700;
}

.text-action {
  padding: 0;
  border: 0;
  background: transparent;
  color: #2563eb;
  font-size: 14px;
  cursor: pointer;
}

.field-hint {
  color: #98a1ae;
  font-size: 12px;
  font-weight: 400;
}

.reference-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.reference-card,
.reference-upload {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 86px;
  height: 86px;
  overflow: hidden;
  border: 1px solid #d9d9d9;
  border-radius: 8px;
  background: #fafafa;
}

.reference-card img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.reference-card > i {
  color: #64748b;
  font-size: 28px;
}

.reference-card button {
  position: absolute;
  top: 3px;
  right: 3px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: rgb(15 23 42 / 70%);
  color: #fff;
  font-size: 13px;
  cursor: pointer;
}

.reference-upload {
  flex-direction: column;
  gap: 4px;
  color: #6b7280;
  font-size: 12px;
  cursor: pointer;
}

.reference-upload:hover {
  border-color: #1677ff;
  color: #1677ff;
}

.reference-upload i {
  font-size: 19px;
}

.ability-field {
  display: flex;
  flex-direction: column;
  gap: 14px;
  margin-top: 2px;
}

.ability-title {
  color: #111827;
  font-size: 14px;
  font-weight: 700;
}

.ability-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px 16px;
}

.ability-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: #333;
  font-size: 14px;
  cursor: pointer;
}

.ability-item input {
  flex: 0 0 auto;
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: #1677ff;
}

.pending-head {
  cursor: default;
}

.pending-badge {
  margin-left: auto;
  color: #333;
  font-size: 16px;
  font-weight: 700;
  line-height: 25px;
}

.preview-panel__content {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 0 40px 24px;
}

.preview-empty,
.preview-ready {
  display: flex;
  flex: 1;
  align-items: center;
  justify-content: center;
  min-height: 0;
}

.preview-empty {
  flex-direction: column;
  gap: 12px;
  color: #9ca3af;
  font-size: 14px;
  text-align: center;
}

.preview-empty img {
  width: 40px;
  height: 40px;
  object-fit: contain;
}

.preview-ready {
  align-items: flex-start;
  padding-top: 40px;
}

.preview-app-card {
  width: min(100%, 520px);
  padding: 24px;
  border: 1px solid #e5e7eb;
  border-radius: 12px;
  background: #fff;
  box-shadow: 0 18px 50px rgb(15 23 42 / 7%);
}

.preview-app-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 16px;
  border-bottom: 1px solid #eef0f3;
}

.preview-app-head img {
  width: 48px;
  height: 48px;
  border-radius: 50%;
  object-fit: cover;
}

.preview-app-head div {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.preview-app-head strong {
  color: #111827;
  font-size: 16px;
}

.preview-app-head span {
  overflow: hidden;
  color: #6b7280;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-app-card > p {
  margin: 20px 0 0;
  color: #374151;
  font-size: 14px;
  line-height: 1.8;
  white-space: pre-wrap;
}

.preview-tags {
  display: flex;
  flex-wrap: wrap;
  gap: 7px;
  margin-top: 18px;
}

.preview-tags span {
  padding: 3px 9px;
  border-radius: 12px;
  background: #eff6ff;
  color: #2563eb;
  font-size: 12px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.agent-create-page,
.agent-create-page * {
  scrollbar-width: thin;
  scrollbar-color: #d8dee8 transparent;
}

@media (max-width: 1180px) {
  .config-panel__header,
  .preview-panel__header,
  .create-actionbar {
    padding-right: 24px;
    padding-left: 24px;
  }

  .config-panel__scroll {
    padding-right: 24px;
    padding-left: 24px;
  }
}

@media (max-width: 900px) {
  .agent-create-page {
    overflow-y: auto;
  }

  .create-workspace {
    flex-direction: column;
    overflow: visible;
  }

  .config-panel,
  .preview-panel {
    flex: none;
  }

  .config-panel {
    border-right: 0;
  }

  .config-panel__scroll {
    overflow: visible;
  }

  .preview-panel {
    min-height: 420px;
    border-top: 1px solid #eef0f3;
  }
}

@media (max-width: 640px) {
  .create-actionbar {
    height: auto;
    min-height: 72px;
    padding-top: 10px;
    padding-bottom: 10px;
  }

  .creator-desc {
    max-width: 190px;
  }

  .publish-button {
    min-width: 74px;
    padding: 0 12px;
  }

  .config-panel__header h1,
  .preview-panel__header h2 {
    font-size: 20px;
  }

  .ability-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .agent-kind-grid {
    grid-template-columns: 1fr;
  }
}
</style>
