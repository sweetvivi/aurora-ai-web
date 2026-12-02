<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CloudOff,
  Crown,
  Download,
  Layers,
  ListTree,
  Loader2,
  Lock,
  Plus,
  Trash2,
  Undo2,
  X,
} from 'lucide-vue-next'
import type { ThesisOutlineNode } from '@/api/thesis'
import DeleteConfirmRow from './DeleteConfirmRow.vue'
import {
  appendChild,
  attachNode,
  canUndoAttach,
  countNodes,
  defaultChildTitle,
  defaultSiblingTitle,
  detachNode,
  findNode,
  insertAfter,
  numbering,
  renameNode,
  type RemovedNode,
} from '../outline'

/**
 * 大纲抽屉
 *
 * 树的增删改都在本地完成，**没有保存按钮**：改动停下 1.2 秒后自动整树覆盖落库，
 * 后端一次 UPDATE 天然原子，不会出现「删了一半」的中间态。
 *
 * 自动保存最怕的是失败得无声无息，所以这里把状态一直摆在按钮原来的位置上：
 * 待保存 / 保存中 / 已自动保存（带时间）/ 失败（可重试）/ 未登录（去登录）。
 *
 * 删除为什么要有「二次确认 + 撤销」两层：
 * 这一页没有保存按钮，删掉 1.2 秒后就落库了，关掉抽屉再打开也回不来。而删除按钮
 * 挤在每行末尾、只在 hover 时显形，误点概率不低。所以先用行内确认拦住手滑（不弹
 * 模态框，不打断连续整理），删完再留 8 秒撤销窗口 —— 确认挡的是「没想到」，撤销兜的是
 * 「想到了但点错了」。
 */
type OutlineSaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error' | 'offline'

const props = defineProps<{
  open: boolean
  nodes: ThesisOutlineNode[]
  label: string
  saveState: OutlineSaveState
  savedAt: string | null
  saveError: string
  /** 用户在左侧表单填的目标字数；用于说明「成文不会超多少」 */
  targetWords: number
  /**
   * 这次大纲是「选了 AI 模型但实际回落成模板」生成的。
   *
   * 生成完只弹一句 `ElMessage.warning`，三秒就没了；用户关掉提示框再看大纲，
   * 无从分辨手里这份是模型写的还是模板拼的。所以状态要留在抽屉里。
   */
  modelFallback?: boolean
}>()

const emit = defineEmits<{
  close: []
  change: [nodes: ThesisOutlineNode[]]
  exportWord: []
  retry: []
  login: []
  upgrade: []
}>()

const collapsed = ref<Record<string, boolean>>({})
const editingId = ref<string | null>(null)
const draft = ref('')
const flashText = ref('')
const editorEl = ref<HTMLInputElement[] | null>(null)

/** 正在等待确认的节点 id：行内换成确认条，避免误点即删 */
const pendingDeleteId = ref<string | null>(null)

/**
 * 最近一次删除的快照，用于撤销。
 *
 * 只留一条：撤销的语义是「刚才那一下」，留一摞历史反而要用户去挑。
 */
const undoable = ref<{ removed: RemovedNode; label: string; count: number } | null>(null)
/** 撤销条的倒计时（秒），归零即关闭窗口 */
const undoLeft = ref(0)
let undoTimer: number | null = null

const UNDO_WINDOW = 8

const numbers = computed(() => numbering(props.nodes))
const total = computed(() => countNodes(props.nodes))

/** 抽屉底部那块状态条：图标 / 标题 / 说明都由 saveState 决定 */
const autosave = computed(() => {
  switch (props.saveState) {
    case 'offline':
      return {
        icon: CloudOff,
        title: '未登录，改动不会保存',
        desc: '登录后每次修改都会自动存进「我的稿件」',
        tone: 'warn' as const,
      }
    case 'pending':
      return {
        icon: Loader2,
        title: '待保存',
        desc: '停下 1 秒后自动写入「我的稿件」',
        tone: 'idle' as const,
      }
    case 'saving':
      return {
        icon: Loader2,
        title: '正在自动保存…',
        desc: '写入「我的稿件」中，无需手动点保存',
        tone: 'busy' as const,
      }
    case 'saved':
      return {
        icon: CheckCircle2,
        title: props.savedAt ? `已自动保存 · ${props.savedAt}` : '已自动保存',
        desc: '已存入「我的稿件」，随时可以回来接着改',
        tone: 'ok' as const,
      }
    case 'error':
      return {
        icon: AlertTriangle,
        title: '自动保存失败',
        desc: props.saveError || '改动还在页面上，点重试再写一次',
        tone: 'error' as const,
      }
    default:
      return {
        icon: CheckCircle2,
        title: '自动保存已开启',
        desc: '改动会在 1 秒后自动存入「我的稿件」',
        tone: 'idle' as const,
      }
  }
})

/** 章标题里已经写了「第一章」，只有二级 / 三级需要补编号前缀 */
function displayTitle(node: ThesisOutlineNode): string {
  if (node.level === 1) return node.title
  const label = numbers.value.get(node.id) ?? ''
  return /^\d+(\.\d+)*\s/.test(node.title) ? node.title : `${label} ${node.title}`
}

function notify(next: ThesisOutlineNode[]) {
  emit('change', next)
}

function showFlash(text: string) {
  flashText.value = text
  window.setTimeout(() => {
    if (flashText.value === text) flashText.value = ''
  }, 2400)
}

function toggle(id: string) {
  collapsed.value = { ...collapsed.value, [id]: !collapsed.value[id] }
}

async function startEdit(node: ThesisOutlineNode) {
  editingId.value = node.id
  draft.value = node.title
  await nextTick()
  const inputs = document.querySelectorAll<HTMLInputElement>('[data-outline-editor]')
  inputs.forEach((input) => {
    if (input.dataset.outlineEditor === node.id) {
      input.focus()
      input.select()
    }
  })
}

function commitEdit() {
  if (!editingId.value) return
  const value = draft.value.trim()
  if (value) {
    notify(renameNode(props.nodes, editingId.value, value))
    showFlash(`已重命名为「${value.length > 22 ? `${value.slice(0, 22)}…` : value}」`)
  }
  editingId.value = null
}

function addChild(node: ThesisOutlineNode) {
  if (node.level >= 3) return
  const title = defaultChildTitle(props.nodes, node.id)
  const result = appendChild(props.nodes, node.id, title)
  collapsed.value = { ...collapsed.value, [node.id]: false }
  notify(result.nodes)
  const created = findNode(result.nodes, result.createdId)
  if (created) void startEdit(created)
}

function addSibling(node: ThesisOutlineNode) {
  const title = defaultSiblingTitle(props.nodes, node.id)
  const result = insertAfter(props.nodes, node.id, title)
  notify(result.nodes)
  const created = findNode(result.nodes, result.createdId)
  if (created) void startEdit(created)
}

/**
 * 点垃圾桶：先不删，把这一行换成确认条。
 *
 * 同时清掉正在改名的状态 —— 输入框失焦会触发 commitEdit，而那一行马上就要
 * 被确认条替换掉，留着编辑态会让 blur 与删除抢同一帧。
 */
function askRemove(node: ThesisOutlineNode) {
  editingId.value = null
  pendingDeleteId.value = node.id
}

function cancelRemove() {
  pendingDeleteId.value = null
}

/** 确认删除：摘下来记好原位置，留给撤销条用 */
function confirmRemove(node: ThesisOutlineNode) {
  pendingDeleteId.value = null
  const label = displayTitle(node)
  // 撤销要按原位置插回，所以必须走 detachNode 拿位置，不能直接用 id 过滤
  const result = detachNode(props.nodes, node.id)
  if (!result.removed) return

  notify(result.nodes)
  startUndo(result.removed, label)
}

/** 删除只影响「标题」这一层；子标题会跟着走，所以提示里把个数说清楚 */
function startUndo(removed: RemovedNode, label: string) {
  const count = countNodes(removed.node.children)
  undoable.value = { removed, label, count }
  undoLeft.value = UNDO_WINDOW
  if (undoTimer !== null) window.clearInterval(undoTimer)
  undoTimer = window.setInterval(() => {
    undoLeft.value -= 1
    // 窗口到了就收回：留着一条点了没反应的「撤销」比不显示更糟
    if (undoLeft.value <= 0) clearUndo()
  }, 1000)
}

function clearUndo() {
  if (undoTimer !== null) window.clearInterval(undoTimer)
  undoTimer = null
  undoable.value = null
  undoLeft.value = 0
}

/**
 * 撤销：把节点按原位置插回。
 *
 * 插回前先确认树没被换掉（重新生成会让所有 id 变新），否则撤销会把上一份大纲的
 * 章节凭空塞进新大纲。父节点已不在时不硬塞到别处 —— 那等于悄悄给节点换爹。
 */
function undoRemove() {
  const snapshot = undoable.value
  if (!snapshot) return

  if (!canUndoAttach(props.nodes, snapshot.removed)) {
    clearUndo()
    showFlash(`大纲已重新生成，无法恢复「${snapshot.label}」`)
    return
  }

  const result = attachNode(props.nodes, snapshot.removed)
  clearUndo()
  if (!result.attached) {
    showFlash(`「${snapshot.label}」的上级标题已被删除，无法原样恢复`)
    return
  }
  notify(result.nodes)
  showFlash(`已恢复「${snapshot.label}」`)
}

/**
 * 键盘。
 *
 * 两个键的监听范围刻意不同：
 * - **ESC** 挂在抽屉元素上：它是「收起确认条」，只有焦点在抽屉里才有意义，
 *   挂在 window 上会和叠在抽屉之上的论文弹窗抢这一个键（那边靠 ESC 关闭）。
 * - **Ctrl / Cmd + Z** 挂 window：点完确认条里的「删除」，按钮消失、焦点落回
 *   body，元素级监听就再也收不到按键了，而用户紧接着要按的正是它。
 */
function onDrawerKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && pendingDeleteId.value) {
    event.stopPropagation()
    cancelRemove()
  }
}

function onWindowKeydown(event: KeyboardEvent) {
  // 输入框里的撤销留给浏览器原生文本撤销 —— 用户此刻要撤的是那个字，不是整章
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey) return
  if (event.key.toLowerCase() !== 'z') return
  if (!undoable.value) return
  if (event.target instanceof HTMLElement && event.target.closest('input, textarea')) return
  event.preventDefault()
  undoRemove()
}

onBeforeUnmount(() => {
  if (undoTimer !== null) window.clearInterval(undoTimer)
  undoTimer = null
  window.removeEventListener('keydown', onWindowKeydown)
})

watch(
  () => props.open,
  (open) => {
    if (open) {
      collapsed.value = {}
      editingId.value = null
      window.addEventListener('keydown', onWindowKeydown)
    } else {
      window.removeEventListener('keydown', onWindowKeydown)
      // 抽屉关了，撤销条也看不见了：留着它只会让下一次打开的界面莫名多出一条
      pendingDeleteId.value = null
      clearUndo()
    }
  },
  { immediate: true },
)

defineExpose({ editorEl })
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="thesis-mask-enter"
      enter-from-class="thesis-mask-enter-from"
      leave-active-class="thesis-mask-leave"
      leave-to-class="thesis-mask-leave-to"
    >
      <div v-if="open" class="thesis-mask" @click="emit('close')" />
    </Transition>

    <Transition
      enter-active-class="thesis-drawer-enter"
      enter-from-class="thesis-drawer-enter-from"
      leave-active-class="thesis-drawer-leave"
      leave-to-class="thesis-drawer-leave-to"
    >
      <aside v-if="open" class="thesis-drawer" @keydown="onDrawerKeydown">
        <header class="thesis-drawer__head">
          <div class="thesis-drawer__head-main">
            <span class="thesis-drawer__icon">
              <ListTree :size="15" />
            </span>
            <h2 class="thesis-drawer__title">论文大纲 · 可编辑</h2>
            <span class="thesis-drawer__tag">已生成</span>
            <span
              v-if="saveState === 'pending'"
              class="thesis-drawer__tag thesis-drawer__tag--warn"
            >待自动保存</span>
            <span v-else-if="saveState === 'saving'" class="thesis-drawer__tag thesis-drawer__tag--busy">
              保存中
            </span>
            <span v-else-if="saveState === 'error'" class="thesis-drawer__tag thesis-drawer__tag--danger">
              保存失败
            </span>
          </div>
          <p class="thesis-drawer__meta">
            {{ label }} · 共 {{ total }} 个节点 · 成文最多超出目标字数 10%（目标
            {{ props.targetWords.toLocaleString() }} 字）
          </p>
          <button class="thesis-drawer__close" type="button" aria-label="关闭" @click="emit('close')">
            <X :size="19" />
          </button>
        </header>

        <div class="thesis-drawer__hint">
          <template v-if="flashText">
            <CheckCircle2 :size="13" color="#10b981" />
            <span class="thesis-drawer__hint-ok">{{ flashText }}</span>
          </template>
          <template v-else>
            <span class="thesis-drawer__hint-dot" />
            <span>点击标题即可改名；行末可增小节 / 增平行节 / 删除。改动自动保存，不消耗额度。</span>
          </template>
          <span v-if="savedAt && saveState === 'saved'" class="thesis-drawer__hint-time">
            上次保存 {{ savedAt }}
          </span>
        </div>

        <div v-if="props.modelFallback" class="thesis-drawer__fallback">
          <AlertTriangle :size="13" />
          <span>模型暂不可用，这份大纲由模板生成。稍后点「重新生成」可以再试一次 AI。</span>
        </div>

        <div class="thesis-drawer__body">
          <div v-if="nodes.length === 0" class="thesis-drawer__empty">
            <Trash2 :size="30" color="#cbd5e1" />
            <p class="thesis-drawer__empty-title">大纲节点已被全部删除</p>
            <p class="thesis-drawer__empty-desc">关闭抽屉后可重新生成一份标准结构</p>
          </div>

          <ul v-else class="thesis-tree">
            <li v-for="chapter in nodes" :key="chapter.id">
              <!-- 章 -->
              <div class="thesis-row thesis-row--1">
                <button class="thesis-row__toggle" type="button" @click="toggle(chapter.id)">
                  <ChevronDown v-if="!collapsed[chapter.id] && chapter.children.length" :size="14" />
                  <ChevronRight v-else-if="chapter.children.length" :size="14" />
                  <span v-else class="thesis-row__dot" />
                </button>

                <DeleteConfirmRow
                  v-if="pendingDeleteId === chapter.id"
                  :label="displayTitle(chapter)"
                  :descendants="countNodes(chapter.children)"
                  @cancel="cancelRemove"
                  @confirm="confirmRemove(chapter)"
                />

                <template v-else>
                  <input
                    v-if="editingId === chapter.id"
                    v-model="draft"
                    :data-outline-editor="chapter.id"
                    class="thesis-row__input thesis-row__input--1"
                    @keydown.enter="commitEdit"
                    @keydown.esc="editingId = null"
                    @blur="commitEdit"
                  />
                  <button v-else class="thesis-row__title thesis-row__title--1" type="button" @click="startEdit(chapter)">
                    {{ chapter.title }}
                  </button>

                  <div class="thesis-row__actions">
                    <button
                      v-if="chapter.level < 3"
                      class="thesis-row__act thesis-row__act--primary"
                      type="button"
                      @click="addChild(chapter)"
                    >
                      <Plus :size="11" />
                      小节
                    </button>
                    <button class="thesis-row__act" type="button" title="增加平行章节" @click="addSibling(chapter)">
                      <Layers :size="13" />
                    </button>
                    <button
                      class="thesis-row__act thesis-row__act--danger"
                      type="button"
                      title="删除"
                      @click="askRemove(chapter)"
                    >
                      <Trash2 :size="13" />
                    </button>
                  </div>
                </template>
              </div>

              <!-- 节 -->
              <ul v-if="!collapsed[chapter.id]" class="thesis-subtree">
                <li v-for="section in chapter.children" :key="section.id">
                  <div class="thesis-row thesis-row--2">
                    <button class="thesis-row__toggle thesis-row__toggle--indent" type="button" @click="toggle(section.id)">
                      <ChevronDown v-if="!collapsed[section.id] && section.children.length" :size="14" />
                      <ChevronRight v-else-if="section.children.length" :size="14" />
                      <span v-else class="thesis-row__dot" />
                    </button>

                    <DeleteConfirmRow
                      v-if="pendingDeleteId === section.id"
                      :label="displayTitle(section)"
                      :descendants="countNodes(section.children)"
                      @cancel="cancelRemove"
                      @confirm="confirmRemove(section)"
                    />

                    <template v-else>
                      <input
                        v-if="editingId === section.id"
                        v-model="draft"
                        :data-outline-editor="section.id"
                        class="thesis-row__input thesis-row__input--2"
                        @keydown.enter="commitEdit"
                        @keydown.esc="editingId = null"
                        @blur="commitEdit"
                      />
                      <button v-else class="thesis-row__title thesis-row__title--2" type="button" @click="startEdit(section)">
                        {{ displayTitle(section) }}
                      </button>

                      <div class="thesis-row__actions">
                        <button
                          v-if="section.level < 3"
                          class="thesis-row__act thesis-row__act--primary"
                          type="button"
                          @click="addChild(section)"
                        >
                          <Plus :size="11" />
                          目
                        </button>
                        <button class="thesis-row__act" type="button" title="增加平行小节" @click="addSibling(section)">
                          <Layers :size="13" />
                        </button>
                        <button
                          class="thesis-row__act thesis-row__act--danger"
                          type="button"
                          title="删除"
                          @click="askRemove(section)"
                        >
                          <Trash2 :size="13" />
                        </button>
                      </div>
                    </template>
                  </div>

                  <!-- 目 -->
                  <ul v-if="!collapsed[section.id]" class="thesis-subtree">
                    <li v-for="item in section.children" :key="item.id">
                      <div class="thesis-row thesis-row--3">
                        <span class="thesis-row__toggle thesis-row__toggle--indent2">
                          <span class="thesis-row__dot" />
                        </span>

                        <DeleteConfirmRow
                          v-if="pendingDeleteId === item.id"
                          :label="displayTitle(item)"
                          :descendants="0"
                          @cancel="cancelRemove"
                          @confirm="confirmRemove(item)"
                        />

                        <template v-else>
                          <input
                            v-if="editingId === item.id"
                            v-model="draft"
                            :data-outline-editor="item.id"
                            class="thesis-row__input thesis-row__input--3"
                            @keydown.enter="commitEdit"
                            @keydown.esc="editingId = null"
                            @blur="commitEdit"
                          />
                          <button v-else class="thesis-row__title thesis-row__title--3" type="button" @click="startEdit(item)">
                            {{ displayTitle(item) }}
                          </button>

                          <div class="thesis-row__actions">
                            <button class="thesis-row__act" type="button" title="增加平行论点" @click="addSibling(item)">
                              <Layers :size="13" />
                            </button>
                            <button
                              class="thesis-row__act thesis-row__act--danger"
                              type="button"
                              title="删除"
                              @click="askRemove(item)"
                            >
                              <Trash2 :size="13" />
                            </button>
                          </div>
                        </template>
                      </div>
                    </li>
                  </ul>
                </li>
              </ul>
            </li>
          </ul>
        </div>

        <!-- 撤销条：删除后的唯一回退入口，8 秒后自动消失（与自动保存落库无关，撤销就是再改一次） -->
        <Transition
          enter-active-class="thesis-undo-enter"
          enter-from-class="thesis-undo-enter-from"
          leave-active-class="thesis-undo-leave"
          leave-to-class="thesis-undo-leave-to"
        >
          <div v-if="undoable" class="thesis-undo" role="status">
            <Trash2 :size="14" class="thesis-undo__icon" />
            <div class="thesis-undo__text">
              <strong class="thesis-undo__title">
                已删除「{{ undoable.label }}」
                <template v-if="undoable.count">及 {{ undoable.count }} 个子标题</template>
              </strong>
              <span class="thesis-undo__desc">{{ undoLeft }} 秒内可撤销</span>
            </div>
            <button class="thesis-undo__act" type="button" @click="undoRemove">
              <Undo2 :size="13" />
              撤销
            </button>
            <button class="thesis-undo__close" type="button" aria-label="关闭提示" @click="clearUndo">
              <X :size="13" />
            </button>
          </div>
        </Transition>

        <footer class="thesis-drawer__foot">
          <!-- 保存按钮原来的位置，现在放自动保存状态：用户不必点，但必须能看见结果 -->
          <div class="thesis-drawer__autosave" :class="`thesis-drawer__autosave--${autosave.tone}`">
            <component
              :is="autosave.icon"
              :size="16"
              class="thesis-drawer__autosave-icon"
              :class="{ 'thesis-spin': saveState === 'saving' }"
            />
            <div class="thesis-drawer__autosave-text">
              <strong class="thesis-drawer__autosave-title">{{ autosave.title }}</strong>
              <span class="thesis-drawer__autosave-desc">{{ autosave.desc }}</span>
            </div>
            <button
              v-if="saveState === 'error'"
              class="thesis-drawer__autosave-act"
              type="button"
              @click="emit('retry')"
            >
              重试
            </button>
            <button
              v-else-if="saveState === 'offline'"
              class="thesis-drawer__autosave-act"
              type="button"
              @click="emit('login')"
            >
              去登录
            </button>
          </div>

          <div class="thesis-drawer__foot-row">
            <button class="thesis-drawer__btn" type="button" @click="emit('close')">关闭，继续编辑</button>
          </div>

          <div class="thesis-drawer__actions">
            <button class="thesis-drawer__export" type="button" @click="emit('exportWord')">
              <Download :size="14" />
              一键导出大纲 Word
            </button>
            <button class="thesis-drawer__unlock" type="button" @click="emit('upgrade')">
              <Lock :size="14" />
              生成全文
              <span class="thesis-drawer__badge">按 token 计费</span>
              <ArrowRight :size="14" />
            </button>
          </div>

          <p class="thesis-drawer__copyright">
            <Crown :size="13" color="#f59e0b" />
            大纲自动保存在「我的稿件」里，可自由修改二次分发
          </p>
        </footer>
      </aside>
    </Transition>
  </Teleport>
</template>

<style scoped>
.thesis-mask {
  position: fixed;
  inset: 0;
  z-index: 70;
  background: rgba(15, 23, 42, 0.4);
  backdrop-filter: blur(1px);
}

.thesis-mask-enter-active,
.thesis-mask-leave-active {
  transition: opacity 0.15s ease;
}

.thesis-mask-enter-from,
.thesis-mask-leave-to {
  opacity: 0;
}

.thesis-drawer {
  position: fixed;
  top: 0;
  right: 0;
  z-index: 75;
  display: flex;
  width: 100%;
  max-width: 672px;
  height: 100%;
  flex-direction: column;
  border-left: 1px solid #e8ecf2;
  background: #fff;
  box-shadow: -8px 0 40px rgba(15, 23, 42, 0.18);
}

.thesis-drawer-enter-active,
.thesis-drawer-leave-active {
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
}

.thesis-drawer-enter-from,
.thesis-drawer-leave-to {
  transform: translateX(100%);
}

.thesis-drawer__head {
  position: relative;
  flex: 0 0 auto;
  border-bottom: 1px solid #f1f5f9;
  padding: 16px 20px;
}

.thesis-drawer__head-main {
  display: flex;
  align-items: center;
  gap: 8px;
}

.thesis-drawer__icon {
  display: flex;
  width: 28px;
  height: 28px;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  background: var(--th-primary, #1677ff);
  color: #fff;
}

.thesis-drawer__title {
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-drawer__tag {
  border-radius: 5px;
  background: #ecfdf5;
  padding: 2px 6px;
  font-size: 10px;
  font-weight: 700;
  color: #059669;
  box-shadow: inset 0 0 0 1px #d1fae5;
}

.thesis-drawer__tag--warn {
  background: #fffbeb;
  color: #d97706;
  box-shadow: inset 0 0 0 1px #fef3c7;
}

.thesis-drawer__tag--busy {
  background: #eff6ff;
  color: #1d4ed8;
  box-shadow: inset 0 0 0 1px #bfdbfe;
}

.thesis-drawer__tag--danger {
  background: #fff1f2;
  color: #be123c;
  box-shadow: inset 0 0 0 1px #fecdd3;
}

.thesis-drawer__meta {
  margin-top: 4px;
  font-size: 12px;
  color: #64748b;
}

.thesis-drawer__close {
  position: absolute;
  top: 14px;
  right: 16px;
  display: flex;
  width: 30px;
  height: 30px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.thesis-drawer__close:hover {
  background: #f1f5f9;
  color: #475569;
}

.thesis-drawer__hint {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  border-bottom: 1px solid #f1f5f9;
  background: #f8fafc;
  padding: 8px 20px;
  font-size: 11px;
  color: #64748b;
}

.thesis-drawer__hint-dot {
  width: 4px;
  height: 4px;
  flex: 0 0 auto;
  border-radius: 50%;
  background: var(--th-primary, #1677ff);
}

.thesis-drawer__hint-ok {
  font-weight: 500;
  color: #059669;
}

.thesis-drawer__hint-time {
  margin-left: auto;
  flex: 0 0 auto;
  color: #94a3b8;
}

/* 回落提示：与上一条 hint 同样贴边，但用琥珀色区分「这不是正常结果」 */
.thesis-drawer__fallback {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 6px;
  border-bottom: 1px solid #fef3c7;
  background: #fffbeb;
  padding: 8px 20px;
  font-size: 11px;
  color: #b45309;
}

.thesis-drawer__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
}

.thesis-drawer__empty {
  display: flex;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
}

.thesis-drawer__empty-title {
  font-size: 13px;
  font-weight: 600;
  color: #475569;
}

.thesis-drawer__empty-desc {
  font-size: 12px;
  color: #94a3b8;
}

.thesis-tree {
  list-style: none;
  margin: 0;
  padding: 0;
}

.thesis-subtree {
  list-style: none;
  margin: 0 0 2px;
  padding: 0 0 0 4px;
  border-left: 1px dashed #e2e8f0;
}

.thesis-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  border-radius: 8px;
  padding: 6px 8px;
  transition: background 0.15s;
}

.thesis-row:hover {
  background: #f8fafc;
}

.thesis-row__toggle {
  display: flex;
  width: 20px;
  height: 20px;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  margin-top: 1px;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.thesis-row__toggle:hover {
  background: #e2e8f0;
  color: #475569;
}

.thesis-row__toggle--indent {
  margin-left: 12px;
}

.thesis-row__toggle--indent2 {
  margin-left: 24px;
  cursor: default;
}

.thesis-row__dot {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #cbd5e1;
}

.thesis-row__title {
  min-width: 0;
  flex: 1;
  border: 0;
  border-radius: 4px;
  background: transparent;
  padding: 2px 4px;
  font-family: inherit;
  text-align: left;
  line-height: 1.55;
  color: #475569;
  cursor: text;
  transition: background 0.15s;
}

.thesis-row__title:hover {
  background: rgba(239, 246, 255, 0.7);
}

.thesis-row__title--1 {
  font-size: 14.5px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-row__title--2 {
  font-size: 13.5px;
  font-weight: 600;
  color: #334155;
}

.thesis-row__title--3 {
  font-size: 12.5px;
  font-weight: 500;
  color: #64748b;
}

.thesis-row__input {
  min-width: 0;
  flex: 1;
  border: 1px solid #60a5fa;
  border-radius: 6px;
  padding: 2px 8px;
  font-family: inherit;
  line-height: 1.55;
  color: #0f172a;
  outline: none;
  box-shadow: 0 0 0 2px rgba(96, 165, 250, 0.18);
}

.thesis-row__input--1 { font-size: 14.5px; font-weight: 700; }
.thesis-row__input--2 { font-size: 13.5px; font-weight: 600; }
.thesis-row__input--3 { font-size: 12.5px; font-weight: 500; }

.thesis-row__actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 2px;
  opacity: 0;
  transition: opacity 0.15s;
}

.thesis-row:hover .thesis-row__actions,
.thesis-row:focus-within .thesis-row__actions {
  opacity: 1;
}

.thesis-row__act {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  padding: 4px 6px;
  font-family: inherit;
  font-size: 11px;
  font-weight: 600;
  color: #94a3b8;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.thesis-row__act:hover {
  background: #f1f5f9;
  color: #334155;
}

.thesis-row__act--primary {
  color: var(--th-primary, #1677ff);
}

.thesis-row__act--primary:hover {
  background: #eff6ff;
  color: #1d4ed8;
}

.thesis-row__act--danger:hover {
  background: #fff1f2;
  color: #e11d48;
}

.thesis-drawer__foot {
  flex: 0 0 auto;
  border-top: 1px solid #f1f5f9;
  padding: 14px 20px 16px;
}

/*
 * 撤销条：贴在底部按钮之上（footer 之前），左边描边用红色提示「刚删了东西」，
 * 但整体是浅色——它是一条提示，不是错误。
 */
.thesis-undo {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 9px;
  border-top: 1px solid #fde68a;
  background: #fffbeb;
  padding: 9px 16px 9px 20px;
}

.thesis-undo__icon {
  flex: 0 0 auto;
  color: #d97706;
}

.thesis-undo__text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}

.thesis-undo__title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 700;
  color: #92400e;
}

.thesis-undo__desc {
  font-size: 11px;
  color: #b45309;
}

.thesis-undo__act {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: 4px;
  border: 1px solid #f59e0b;
  border-radius: 7px;
  background: #fff;
  padding: 4px 10px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 700;
  color: #b45309;
  cursor: pointer;
  transition: background 0.15s;
}

.thesis-undo__act:hover {
  background: #fef3c7;
}

.thesis-undo__close {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: #b45309;
  cursor: pointer;
  opacity: 0.6;
  transition: opacity 0.15s, background 0.15s;
}

.thesis-undo__close:hover {
  opacity: 1;
  background: #fef3c7;
}

.thesis-undo-enter-active,
.thesis-undo-leave-active {
  transition: opacity 0.18s ease, transform 0.18s ease;
}

.thesis-undo-enter-from,
.thesis-undo-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

/* 自动保存状态条：替代原来的「保存稿件」按钮，外观要够显眼让人放心 */
.thesis-drawer__autosave {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
  border: 1px solid #e8ecf2;
  border-radius: 10px;
  background: #f8fafc;
  padding: 9px 12px;
}

.thesis-drawer__autosave--ok {
  border-color: #d1fae5;
  background: #ecfdf5;
}

.thesis-drawer__autosave--busy {
  border-color: #bfdbfe;
  background: #eff6ff;
}

.thesis-drawer__autosave--warn {
  border-color: #fef3c7;
  background: #fffbeb;
}

.thesis-drawer__autosave--error {
  border-color: #fecdd3;
  background: #fff1f2;
}

.thesis-drawer__autosave-icon {
  flex: 0 0 auto;
  color: #94a3b8;
}

.thesis-drawer__autosave--ok .thesis-drawer__autosave-icon { color: #059669; }
.thesis-drawer__autosave--busy .thesis-drawer__autosave-icon { color: #2563eb; }
.thesis-drawer__autosave--warn .thesis-drawer__autosave-icon { color: #d97706; }
.thesis-drawer__autosave--error .thesis-drawer__autosave-icon { color: #e11d48; }

.thesis-drawer__autosave-text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}

.thesis-drawer__autosave-title {
  font-size: 12.5px;
  font-weight: 700;
  color: #334155;
}

.thesis-drawer__autosave--ok .thesis-drawer__autosave-title { color: #047857; }
.thesis-drawer__autosave--busy .thesis-drawer__autosave-title { color: #1d4ed8; }
.thesis-drawer__autosave--warn .thesis-drawer__autosave-title { color: #b45309; }
.thesis-drawer__autosave--error .thesis-drawer__autosave-title { color: #be123c; }

.thesis-drawer__autosave-desc {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-drawer__autosave-act {
  flex: 0 0 auto;
  border: 1px solid currentcolor;
  border-radius: 7px;
  background: #fff;
  padding: 4px 10px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: #be123c;
  cursor: pointer;
}

.thesis-drawer__autosave--warn .thesis-drawer__autosave-act {
  color: #b45309;
}

.thesis-drawer__autosave-act:hover {
  filter: brightness(0.95);
}

.thesis-drawer__foot-row {
  display: grid;
  grid-template-columns: 1fr;
  gap: 8px;
  margin-bottom: 10px;
}

.thesis-drawer__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid #e8ecf2;
  border-radius: 10px;
  background: #fff;
  padding: 9px 12px;
  font-family: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.thesis-drawer__btn:hover:not(:disabled) {
  background: #f8fafc;
  border-color: #cbd5e1;
}

.thesis-drawer__btn:disabled {
  cursor: wait;
  opacity: 0.7;
}

.thesis-drawer__actions {
  display: grid;
  grid-template-columns: 2fr 3fr;
  gap: 8px;
}

.thesis-drawer__export {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px solid #bfdbfe;
  border-radius: 10px;
  background: #eff6ff;
  padding: 11px 12px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 600;
  color: #1d4ed8;
  cursor: pointer;
  transition: background 0.15s;
}

.thesis-drawer__export:hover {
  background: #dbeafe;
}

.thesis-drawer__unlock {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 0;
  border-radius: 10px;
  background: linear-gradient(90deg, #2563eb, #4f46e5);
  padding: 11px 12px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 700;
  color: #fff;
  box-shadow: 0 6px 16px rgba(37, 99, 235, 0.25);
  cursor: pointer;
  transition: box-shadow 0.15s;
}

.thesis-drawer__unlock:hover {
  box-shadow: 0 8px 22px rgba(37, 99, 235, 0.35);
}

.thesis-drawer__badge {
  border-radius: 4px;
  background: rgba(255, 255, 255, 0.22);
  padding: 1px 5px;
  font-size: 10px;
  font-weight: 700;
}

.thesis-drawer__copyright {
  display: flex;
  align-items: center;
  gap: 4px;
  margin-top: 10px;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-spin {
  animation: thesis-spin 0.9s linear infinite;
}

@keyframes thesis-spin {
  to { transform: rotate(360deg); }
}
</style>
