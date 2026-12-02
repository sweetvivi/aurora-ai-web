<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { Plus, Refresh, Search, WarningFilled } from '@element-plus/icons-vue'
import { AdminApiError } from '@/api/adminHttp'
import {
  addModelFallbackMember,
  batchRemoveModelFallbackMembers,
  batchSetModelFallbackMemberEnabled,
  createModelFallbackGroup,
  deleteModelFallbackGroup,
  fetchModelFallbackCandidates,
  fetchModelFallbackGroup,
  fetchModelFallbackGroups,
  fetchModelFallbackSites,
  removeModelFallbackMember,
  reorderModelFallbackMembers,
  restoreModelFallbackPriceOrder,
  setModelFallbackMemberEnabled,
  updateModelFallbackGroup,
  type ModelFallbackBatchMemberResult,
  type ModelFallbackCandidate,
  type ModelFallbackGroup,
  type ModelFallbackGroupRequest,
  type ModelFallbackMember,
  type ModelFallbackModelType,
  type ModelFallbackStatus,
} from '@/api/modelFallbackAdmin'
import { priceHint, priceLabel, sortPriceOf } from '@/utils/modelPrice'
import { MODEL_TYPE_OPTIONS, MODEL_TYPE_TEXT, type AdminSite } from '@/api/modelAdmin'
import { buildVideoDurationValues, MIN_VIDEO_DURATION, MAX_VIDEO_DURATION } from '@/utils/videoDurationRange'
import { toUserMessage, toUserFacingError } from '@/utils/backendError'

const GROUP_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/

/**
 * 组级时长覆盖的可选档位（秒）。
 *
 * 只覆盖时长这一维：分辨率与画幅仍由成员交集决定，因为它们不像时长那样「运营更懂业务」——
 * 成员做不到的清晰度，覆盖了也只会让上游 400。
 */
const GROUP_DURATION_PRESETS = [1, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30] as const

const query = reactive({
  type: 'all' as ModelFallbackModelType | 'all',
  siteId: undefined as number | undefined,
  globalOnly: false,
})

const groups = ref<ModelFallbackGroup[]>([])
const sites = ref<AdminSite[]>([])
const loading = ref(false)

const siteNameById = computed(
  () => new Map(sites.value.map((site) => [site.id, site.displayName || site.siteKey])),
)

function isHttpStatus(error: unknown, status: number) {
  return error instanceof AdminApiError && error.status === status
}

function typeText(type: ModelFallbackModelType) {
  return MODEL_TYPE_TEXT[type] || type
}

function statusText(status: ModelFallbackStatus) {
  return status === 'ACTIVE' ? '启用' : '停用'
}

function orderingText(mode: ModelFallbackGroup['orderingMode']) {
  return mode === 'CUSTOM' ? '自定义顺序' : '价格从低到高'
}

function scopeText(group: Pick<ModelFallbackGroup, 'global' | 'siteId'>) {
  if (group.global || group.siteId == null) return '全局'
  return siteNameById.value.get(group.siteId) || `站点 #${group.siteId}`
}

function formatDate(value?: string | null) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function memberReason(member: ModelFallbackMember) {
  if (!member.enabled || member.ineligibleReason === 'member is disabled') return '成员已停用'
  const reason = member.ineligibleReason || ''
  if (reason.includes('upstream is unavailable')) return '上游不可用'
  if (reason.includes('does not match group type')) return '模型类型与版本组不一致'
  if (reason.includes('global group can only contain global')) {
    return '全局组只能包含全局模型'
  }
  if (reason.includes('same site')) return '模型不属于该站点或全局'
  if (reason.startsWith('model status is')) return '模型本身未启用'
  return reason || '当前不可执行'
}

function groupRowClass({ row }: { row: ModelFallbackGroup }) {
  return row.eligibleMemberCount === 0 ? 'fallback-row--warning' : ''
}

async function loadSites() {
  try {
    sites.value = await fetchModelFallbackSites()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  }
}

async function fetchList() {
  loading.value = true
  try {
    groups.value = await fetchModelFallbackGroups({
      type: query.type === 'all' ? undefined : query.type,
      siteId: query.globalOnly ? undefined : query.siteId,
      globalOnly: query.globalOnly,
    })
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
}

function onGlobalOnlyChange(value: string | number | boolean) {
  query.globalOnly = Boolean(value)
  if (query.globalOnly) query.siteId = undefined
  void fetchList()
}

function onSiteChange(value: number | undefined) {
  if (value != null) query.globalOnly = false
  void fetchList()
}

function resetQuery() {
  query.type = 'all'
  query.siteId = undefined
  query.globalOnly = false
  void fetchList()
}

async function refresh() {
  await Promise.all([loadSites(), fetchList()])
}

function matchesCurrentQuery(group: ModelFallbackGroup) {
  if (query.type !== 'all' && group.modelType !== query.type) return false
  if (query.globalOnly) return group.global
  if (query.siteId != null) return group.siteId === query.siteId
  return true
}

function upsertGroup(updated: ModelFallbackGroup) {
  const index = groups.value.findIndex((item) => item.id === updated.id)
  if (!matchesCurrentQuery(updated)) {
    if (index >= 0) groups.value.splice(index, 1)
    return
  }
  if (index >= 0) {
    groups.value[index] = updated
  } else {
    groups.value.push(updated)
  }
  groups.value.sort((left, right) => left.sortOrder - right.sortOrder || left.id - right.id)
  applyDetail(updated)
}

/* ------------------------------ 创建与编辑 ------------------------------ */

const groupDialogVisible = ref(false)
const editingGroup = ref<ModelFallbackGroup | null>(null)
const groupSubmitting = ref(false)
const groupForm = reactive({
  siteId: undefined as number | undefined,
  groupKey: '',
  displayName: '',
  modelType: 'CHAT' as ModelFallbackModelType,
  status: 'ACTIVE' as ModelFallbackStatus,
  sortOrder: 0,
  /** 组级时长覆盖；null = 按成员自动取交集 */
  durationMode: null as 'range' | 'set' | null,
  durationMin: 4 as number | undefined,
  durationMax: 15 as number | undefined,
  durationOptions: [] as number[],
})

/** 只有视频组才谈得上时长覆盖 */
const isVideoGroup = computed(() => groupForm.modelType === 'VIDEO')

function resetDurationOverride() {
  Object.assign(groupForm, {
    durationMode: null,
    durationMin: 4,
    durationMax: 15,
    durationOptions: [],
  })
}

function openCreate() {
  editingGroup.value = null
  Object.assign(groupForm, {
    siteId: undefined,
    groupKey: '',
    displayName: '',
    modelType: 'CHAT',
    status: 'ACTIVE',
    sortOrder: 0,
  })
  resetDurationOverride()
  groupDialogVisible.value = true
}

function openEdit(group: ModelFallbackGroup) {
  editingGroup.value = group
  Object.assign(groupForm, {
    siteId: group.siteId ?? undefined,
    groupKey: group.groupKey,
    displayName: group.displayName,
    modelType: group.modelType,
    status: group.status,
    sortOrder: group.sortOrder,
  })
  resetDurationOverride()
  const declared = group.durations ?? []
  if (group.durationMode && declared.length) {
    groupForm.durationMode = group.durationMode === 'set' ? 'set' : 'range'
    if (groupForm.durationMode === 'range') {
      groupForm.durationMin = Math.min(...declared)
      groupForm.durationMax = Math.max(...declared)
      groupForm.durationOptions = [...declared]
    } else {
      groupForm.durationOptions = [...declared]
    }
  }
  groupDialogVisible.value = true
}

/** 切到区间模式时把已填的档位压缩成端点，避免两套输入互相矛盾 */
function onGroupDurationModeChange(mode: string | number | boolean | undefined) {
  if (mode === 'range') {
    const values = groupForm.durationOptions.length
      ? groupForm.durationOptions
      : [groupForm.durationMin, groupForm.durationMax].filter(
          (value): value is number => typeof value === 'number',
        )
    if (values.length) {
      groupForm.durationMin = Math.min(...values)
      groupForm.durationMax = Math.max(...values)
    }
  } else if (mode === 'set' && !groupForm.durationOptions.length) {
    const min = Number(groupForm.durationMin ?? 4)
    const max = Number(groupForm.durationMax ?? 15)
    groupForm.durationOptions = GROUP_DURATION_PRESETS.filter(
      (second) => second >= min && second <= max,
    )
  }
}

function buildGroupPayload(): ModelFallbackGroupRequest | null {
  const groupKey = groupForm.groupKey.trim()
  const displayName = groupForm.displayName.trim()
  const sortOrder = Number(groupForm.sortOrder)

  if (!GROUP_KEY_PATTERN.test(groupKey)) {
    ElMessage.warning(
      '版本组 key 需以字母或数字开头，只能包含字母、数字、点、下划线和连字符，最长 128 位',
    )
    return null
  }
  if (!displayName) {
    ElMessage.warning('请填写显示名称')
    return null
  }
  if (displayName.length > 128) {
    ElMessage.warning('显示名称不能超过 128 个字符')
    return null
  }
  if (!Number.isInteger(sortOrder) || sortOrder < 0) {
    ElMessage.warning('展示顺序必须是非负整数')
    return null
  }

  const payload: ModelFallbackGroupRequest = {
    siteId:
      groupForm.siteId == null || String(groupForm.siteId).trim() === ''
        ? null
        : Number(groupForm.siteId),
    groupKey,
    displayName,
    modelType: groupForm.modelType,
    status: groupForm.status,
    sortOrder,
  }

  // 时长覆盖是视频组独有的；不填 = 不传，后端据此清除覆盖，回到「按成员取交集」。
  if (isVideoGroup.value && groupForm.durationMode) {
    if (groupForm.durationMode === 'range') {
      const min = Number(groupForm.durationMin)
      const max = Number(groupForm.durationMax)
      if (!Number.isInteger(min) || !Number.isInteger(max)) {
        ElMessage.warning('请填写最短和最长时长，且必须为整数秒')
        return null
      }
      if (min < MIN_VIDEO_DURATION || max > MAX_VIDEO_DURATION || min > max) {
        ElMessage.warning(`时长需在 ${MIN_VIDEO_DURATION}–${MAX_VIDEO_DURATION} 秒之间，且最短不大于最长`)
        return null
      }
      payload.durationMode = 'range'
      payload.durations = min === max ? [min] : [min, max]
    } else {
      const built = buildVideoDurationValues(groupForm.durationOptions)
      if (!built.ok) {
        ElMessage.warning(built.error)
        return null
      }
      payload.durationMode = 'set'
      payload.durations = built.durations
    }
  }

  return payload
}

async function confirmSensitiveGroupChange(payload: ModelFallbackGroupRequest) {
  const original = editingGroup.value
  if (!original || original.memberCount === 0) return true

  const changes: string[] = []
  if (payload.groupKey !== original.groupKey) {
    changes.push('版本组 key 会改变，已缓存或已提交旧 key 的调用方将无法继续命中该组')
  }
  if ((payload.siteId ?? null) !== (original.siteId ?? null)) {
    changes.push('站点作用域会改变，现有成员必须仍满足全局/站点规则')
  }
  if (payload.modelType !== original.modelType) {
    changes.push('模型类型会改变，现有成员必须与新类型一致')
  }
  if (!changes.length) return true

  try {
    await ElMessageBox.confirm(changes.join('；'), '现有成员可能受影响', {
      confirmButtonText: '确认修改',
      cancelButtonText: '取消',
      type: 'warning',
    })
    return true
  } catch {
    return false
  }
}

async function submitGroup() {
  if (groupSubmitting.value) return
  const payload = buildGroupPayload()
  if (!payload) return
  if (!(await confirmSensitiveGroupChange(payload))) return

  groupSubmitting.value = true
  try {
    const updated = editingGroup.value
      ? await updateModelFallbackGroup(editingGroup.value.id, payload)
      : await createModelFallbackGroup(payload)
    upsertGroup(updated)
    groupDialogVisible.value = false
    ElMessage.success(editingGroup.value ? '版本组已保存' : '版本组已创建')
    await fetchList()
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
    if (isHttpStatus(error, 404)) {
      groupDialogVisible.value = false
      await fetchList()
    }
  } finally {
    groupSubmitting.value = false
  }
}

async function removeGroup(group: ModelFallbackGroup) {
  try {
    await ElMessageBox.confirm(
      `确定删除「${group.displayName}」？只删除版本组和成员关系，不会删除任何具体模型。`,
      '删除版本组',
      {
        confirmButtonText: '删除',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
  } catch {
    return
  }

  try {
    await deleteModelFallbackGroup(group.id)
    groups.value = groups.value.filter((item) => item.id !== group.id)
    if (detail.value?.id === group.id) closeDetail()
    ElMessage.success('版本组已删除')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
    if (isHttpStatus(error, 404)) await fetchList()
  }
}

/* -------------------------------- 详情 -------------------------------- */

const detailVisible = ref(false)
const detail = ref<ModelFallbackGroup | null>(null)
const detailLoading = ref(false)
const memberOrder = ref<ModelFallbackMember[]>([])
const customOrderEditing = ref(false)

function applyDetail(group: ModelFallbackGroup) {
  detail.value = group
  memberOrder.value = [...(group.members ?? [])]
  customOrderEditing.value = false
  pruneMemberSelection()
}

function closeDetail() {
  detailVisible.value = false
  detail.value = null
  memberOrder.value = []
  customOrderEditing.value = false
  memberSelection.value = []
}

async function loadDetail(id: number, quiet = false) {
  detailLoading.value = true
  try {
    const group = await fetchModelFallbackGroup(id)
    applyDetail(group)
    upsertGroup(group)
    return group
  } catch (error) {
    if (!quiet) ElMessage.error(toUserMessage(error, 'load'))
    if (isHttpStatus(error, 404)) {
      closeDetail()
      await fetchList()
    }
    return null
  } finally {
    detailLoading.value = false
  }
}

async function openDetail(group: ModelFallbackGroup) {
  applyDetail(group)
  detailVisible.value = true
  await loadDetail(group.id)
}

const isCustomOrder = computed(
  () => detail.value?.orderingMode === 'CUSTOM' || customOrderEditing.value,
)

const canDragMembers = computed(() => isCustomOrder.value && !reorderSaving.value)

function toggleCustomOrderEditing() {
  if (!detail.value || detail.value.orderingMode === 'CUSTOM') return
  customOrderEditing.value = !customOrderEditing.value
  resetDragState()
}

/* ------------------------------ 成员操作 ------------------------------ */

const memberSavingIds = ref(new Set<number>())

function memberSaving(modelId: number) {
  return memberSavingIds.value.has(modelId)
}

function setMemberSaving(modelId: number, saving: boolean) {
  const next = new Set(memberSavingIds.value)
  if (saving) next.add(modelId)
  else next.delete(modelId)
  memberSavingIds.value = next
}

async function toggleMember(member: ModelFallbackMember, value: string | number | boolean) {
  if (!detail.value || memberSaving(member.modelId)) return
  const enabled = Boolean(value)
  setMemberSaving(member.modelId, true)
  try {
    const updated = await setModelFallbackMemberEnabled(detail.value.id, member.modelId, enabled)
    applyDetail(updated)
    upsertGroup(updated)
    ElMessage.success(enabled ? '成员已启用' : '成员已停用')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
    if (isHttpStatus(error, 404)) {
      closeDetail()
      await fetchList()
    } else if (isHttpStatus(error, 400) || isHttpStatus(error, 409)) {
      await loadDetail(detail.value.id, true)
    }
  } finally {
    setMemberSaving(member.modelId, false)
  }
}

async function removeMember(member: ModelFallbackMember) {
  if (!detail.value) return
  try {
    await ElMessageBox.confirm(
      `将「${member.modelName}」从当前版本组移除？不会删除模型本身。`,
      '移除成员',
      {
        confirmButtonText: '移除',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
  } catch {
    return
  }

  try {
    const updated = await removeModelFallbackMember(detail.value.id, member.modelId)
    applyDetail(updated)
    upsertGroup(updated)
    ElMessage.success('成员已移除')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
    if (isHttpStatus(error, 404)) {
      closeDetail()
      await fetchList()
    } else if (isHttpStatus(error, 409)) {
      await loadDetail(detail.value.id, true)
    }
  }
}

/* ------------------------------ 成员多选编辑 ------------------------------ */

/**
 * 成员的多选只在「当前详情组」内有效。
 *
 * 批量启用/停用/移除各走一个专用接口，一次调用即返回整组快照，
 * 所以不再有「逐条串行 + 最后一条覆盖」的时序问题，也不需要在客户端拼接失败清单；
 * 需要处理的只剩后端明确跳过的成员（`skipped`）。
 */
const memberSelection = ref<number[]>([])

const allMembersSelected = computed(
  () => memberOrder.value.length > 0 && memberSelection.value.length === memberOrder.value.length,
)

const selectedMembers = computed(() => {
  const chosen = new Set(memberSelection.value)
  return memberOrder.value.filter((member) => chosen.has(member.modelId))
})

const memberBatchSaving = ref(false)

const memberSelectionIndeterminate = computed(
  () => memberSelection.value.length > 0 && memberSelection.value.length < memberOrder.value.length,
)

function pruneMemberSelection() {
  if (!memberSelection.value.length) return
  const alive = new Set(memberOrder.value.map((member) => member.modelId))
  const next = memberSelection.value.filter((modelId) => alive.has(modelId))
  if (next.length !== memberSelection.value.length) memberSelection.value = next
}

function toggleMemberSelection(modelId: number, checked: boolean) {
  const next = new Set(memberSelection.value)
  if (checked) next.add(modelId)
  else next.delete(modelId)
  memberSelection.value = [...next]
}

function toggleSelectAllMembers(checked: boolean) {
  memberSelection.value = checked ? memberOrder.value.map((member) => member.modelId) : []
}

function clearMemberSelection() {
  memberSelection.value = []
}

/**
 * 批量启用/停用：只处理状态确实需要变化的成员，避免无意义写请求。
 *
 * 后端是部分成功语义 —— 不满足条件的成员进 `skipped` 而整批不失败，
 * 所以这里不需要逐条 try/catch，也不必再关心「第几条断了」。
 */
async function batchSetMemberEnabled(enabled: boolean) {
  const group = detail.value
  if (!group || memberBatchSaving.value) return
  const targets = selectedMembers.value.filter((member) => member.enabled !== enabled)
  if (!targets.length) {
    ElMessage.info(enabled ? '选中的成员都已启用' : '选中的成员都已停用')
    return
  }

  try {
    await ElMessageBox.confirm(
      `将 ${targets.length} 个成员${enabled ? '启用' : '停用'}？${
        enabled ? '启用后仍需满足类型、作用域与上游可用条件才会真正参与降级。' : ''
      }`,
      enabled ? '批量启用成员' : '批量停用成员',
      { confirmButtonText: enabled ? '启用' : '停用', cancelButtonText: '取消', type: 'warning' },
    )
  } catch {
    return
  }

  memberBatchSaving.value = true
  try {
    const result = await batchSetModelFallbackMemberEnabled(
      group.id,
      targets.map((member) => member.modelId),
      enabled,
    )
    applyBatchResult(result, enabled ? '启用' : '停用')
  } catch (error) {
    ElMessage.error(toUserFacingError(error, `批量${enabled ? '启用' : '停用'}失败`))
    // 整批失败时组状态可能与后端不一致（例如组已被删除），拉一次最新详情兜底。
    if (isHttpStatus(error, 404)) {
      closeDetail()
      await fetchList()
    }
  } finally {
    memberBatchSaving.value = false
  }
  pruneMemberSelection()
}

async function batchRemoveMembers() {
  const group = detail.value
  if (!group || memberBatchSaving.value) return
  const targets = [...selectedMembers.value]
  if (!targets.length) return

  try {
    await ElMessageBox.confirm(
      `将 ${targets.length} 个成员从当前版本组移除？只解除成员关系，不会删除任何具体模型。`,
      '批量移除成员',
      { confirmButtonText: '移除', cancelButtonText: '取消', type: 'warning' },
    )
  } catch {
    return
  }

  memberBatchSaving.value = true
  try {
    const result = await batchRemoveModelFallbackMembers(
      group.id,
      targets.map((member) => member.modelId),
    )
    applyBatchResult(result, '移除')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'delete'))
    if (isHttpStatus(error, 404)) {
      closeDetail()
      await fetchList()
    }
  } finally {
    memberBatchSaving.value = false
  }
  pruneMemberSelection()
}

/**
 * 把成员批量接口的返回落到界面上。
 *
 * 后端已经返回整组快照，直接替换详情即可，不必再拉一次；`skipped` 单独提示，
 * 因为它是「业务上没动」而不是「请求失败」，混在错误消息里会让人误以为要重试。
 */
function applyBatchResult(result: ModelFallbackBatchMemberResult, verb: string) {
  applyDetail(result.group)
  upsertGroup(result.group)

  const { applied, unchanged, skipped } = result
  const parts: string[] = []
  if (applied) parts.push(`${verb} ${applied} 个`)
  if (unchanged) parts.push(`${unchanged} 个本来就无需变更`)

  if (skipped.length) {
    const reasons = summarizeSkipped(result)
    ElMessage.warning(
      `${parts.join('，') || '没有成员发生变化'}；跳过 ${skipped.length} 个：${reasons}`,
    )
    return
  }
  ElMessage.success(parts.join('，') || '没有成员发生变化')
}

/** 把 skipped 的 modelId 换回模型名并聚合相同原因，避免同一句话刷一长串 */
function summarizeSkipped(result: ModelFallbackBatchMemberResult): string {
  const nameOf = new Map(memberOrder.value.map((member) => [member.modelId, member.modelName]))
  const byReason = new Map<string, string[]>()
  for (const item of result.skipped) {
    const name = nameOf.get(item.modelId) ?? `#${item.modelId}`
    const names = byReason.get(item.reason) ?? []
    names.push(name)
    byReason.set(item.reason, names)
  }
  return [...byReason.entries()]
    .map(([reason, names]) => `${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}（${reason}）`)
    .join('；')
}

/* ------------------------------- 候选成员 ------------------------------- */

const candidateVisible = ref(false)
const candidateLoading = ref(false)
const candidates = ref<ModelFallbackCandidate[]>([])
const addingModelId = ref<number | null>(null)

/** 候选搜索：候选列表一次全量拉回，搜索只做前端过滤，不再打接口 */
const candidateKeyword = ref('')

const filteredCandidates = computed(() => {
  const keyword = candidateKeyword.value.trim().toLowerCase()
  if (!keyword) return candidates.value
  return candidates.value.filter((candidate) => {
    const fields = [
      candidate.modelName,
      candidate.modelKey,
      candidate.company ?? '',
      candidate.route ?? '',
      String(candidate.modelId),
    ]
    return fields.some((field) => field.toLowerCase().includes(keyword))
  })
})

const candidateKeywordActive = computed(() => candidateKeyword.value.trim().length > 0)

const memberModelIds = computed(
  () => new Set((detail.value?.members ?? []).map((member) => member.modelId)),
)

function isJoined(modelId: number) {
  return memberModelIds.value.has(modelId)
}

async function loadCandidates(quiet = false) {
  if (!detail.value) return
  candidateLoading.value = true
  try {
    const list = await fetchModelFallbackCandidates(detail.value.modelType, detail.value.siteId)
    candidates.value = [...list].sort((left, right) => {
      return sortPriceOf(left.pricing) - sortPriceOf(right.pricing) || left.modelId - right.modelId
    })
  } catch (error) {
    if (!quiet) ElMessage.error(toUserMessage(error, 'load'))
    if (isHttpStatus(error, 404)) {
      closeDetail()
      candidateVisible.value = false
      await fetchList()
    }
  } finally {
    candidateLoading.value = false
  }
}

/** 上游分组悬停说明：说明这列从哪来，避免被误认为本地的版本组 */
function upstreamGroupsTitle(groups?: string[] | null): string {
  if (!groups?.length) {
    return '上游定价目录里没有这个模型，或它没有开启任何分组'
  }
  return `New API 为这个模型开启的分组：${groups.join('、')}。分组决定价格倍率。`
}

async function openCandidates() {
  if (!detail.value) return
  candidateKeyword.value = ''
  candidateVisible.value = true
  await loadCandidates()
}

async function addCandidate(candidate: ModelFallbackCandidate) {
  if (!detail.value || isJoined(candidate.modelId) || addingModelId.value != null) return
  addingModelId.value = candidate.modelId
  try {
    const updated = await addModelFallbackMember(detail.value.id, candidate.modelId, true)
    applyDetail(updated)
    upsertGroup(updated)
    ElMessage.success(`已加入「${candidate.modelName}」`)
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '加入成员失败'))
    if (isHttpStatus(error, 409)) {
      await Promise.all([loadDetail(detail.value.id, true), loadCandidates(true)])
    } else if (isHttpStatus(error, 400)) {
      await loadCandidates(true)
    }
  } finally {
    addingModelId.value = null
  }
}

/* ------------------------------- 成员排序 ------------------------------- */

const draggingIndex = ref<number | null>(null)
const dragOverIndex = ref<number | null>(null)
const reorderSaving = ref(false)

function startMemberDrag(index: number, event: DragEvent) {
  if (!canDragMembers.value) {
    event.preventDefault()
    return
  }
  draggingIndex.value = index
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('text/plain', String(index))
  }
}

function overMember(index: number, event: DragEvent) {
  if (!canDragMembers.value || draggingIndex.value == null) return
  event.preventDefault()
  dragOverIndex.value = index
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}

function dropMember(index: number, event: DragEvent) {
  event.preventDefault()
  if (!canDragMembers.value) return
  const rawIndex = event.dataTransfer?.getData('text/plain')
  const from = rawIndex !== undefined && rawIndex !== '' ? Number(rawIndex) : draggingIndex.value
  if (from == null || !Number.isInteger(from) || from < 0 || from >= memberOrder.value.length) {
    resetDragState()
    return
  }
  firstReorder(from, index)
}

function firstReorder(from: number, to: number) {
  if (from === to) {
    resetDragState()
    return
  }
  const next = [...memberOrder.value]
  const [moved] = next.splice(from, 1)
  if (!moved) {
    resetDragState()
    return
  }
  next.splice(to, 0, moved)
  memberOrder.value = next
  resetDragState()
  void saveMemberOrder()
}

function resetDragState() {
  draggingIndex.value = null
  dragOverIndex.value = null
}

async function saveMemberOrder() {
  const group = detail.value
  if (!group || reorderSaving.value) return
  reorderSaving.value = true
  try {
    const updated = await reorderModelFallbackMembers(
      group.id,
      memberOrder.value.map((member) => member.modelId),
    )
    applyDetail(updated)
    upsertGroup(updated)
    ElMessage.success('降级顺序已保存')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
    if (isHttpStatus(error, 404)) {
      closeDetail()
      await fetchList()
    } else {
      await loadDetail(group.id, true)
    }
  } finally {
    reorderSaving.value = false
  }
}

async function restorePriceOrder() {
  if (!detail.value || reorderSaving.value) return
  try {
    await ElMessageBox.confirm(
      '恢复后成员将按有效价格从低到高排列，并取消当前自定义顺序。',
      '恢复价格顺序',
      {
        confirmButtonText: '恢复',
        cancelButtonText: '取消',
        type: 'warning',
      },
    )
  } catch {
    return
  }

  reorderSaving.value = true
  try {
    const updated = await restoreModelFallbackPriceOrder(detail.value.id)
    applyDetail(updated)
    upsertGroup(updated)
    ElMessage.success('已恢复价格顺序')
  } catch (error) {
    ElMessage.error(toUserFacingError(error, '恢复价格顺序失败'))
    if (isHttpStatus(error, 404)) {
      closeDetail()
      await fetchList()
    } else {
      await loadDetail(detail.value.id, true)
    }
  } finally {
    reorderSaving.value = false
  }
}

onMounted(refresh)
</script>

<template>
  <div class="admin-page">
    <header class="admin-page__head">
      <div>
        <h1>模型降级</h1>
        <p>
          管理前台展示的模型版本组、组内成员与降级顺序。用户侧只看到版本组名称并提交
          <code>groupKey</code>，成员切换完全由后端执行。
        </p>
      </div>
      <el-button type="primary" @click="openCreate">
        <el-icon><Plus /></el-icon>
        新建版本组
      </el-button>
    </header>

    <el-card shadow="never" class="admin-card">
      <div class="admin-toolbar">
        <el-select
          v-model="query.type"
          class="admin-toolbar__type"
          aria-label="模型类型"
          @change="fetchList"
        >
          <el-option label="全部类型" value="all" />
          <el-option
            v-for="item in MODEL_TYPE_OPTIONS"
            :key="item.value"
            :label="item.label"
            :value="item.value"
          />
        </el-select>
        <el-select
          v-model="query.siteId"
          class="admin-toolbar__site"
          placeholder="全部站点"
          clearable
          :disabled="query.globalOnly"
          @change="onSiteChange"
        >
          <el-option
            v-for="site in sites"
            :key="site.id"
            :label="`${site.displayName || site.siteKey} (#${site.id})`"
            :value="site.id"
          />
        </el-select>
        <label class="scope-filter">
          <el-switch
            :model-value="query.globalOnly"
            inline-prompt
            active-text="全"
            inactive-text="站"
            @change="onGlobalOnlyChange"
          />
          <span>仅看全局组</span>
        </label>
        <el-button type="primary" plain @click="fetchList">查询</el-button>
        <el-button @click="resetQuery">重置</el-button>
        <span class="admin-toolbar__spacer" />
        <el-button :loading="loading" @click="refresh">
          <el-icon><Refresh /></el-icon>
          刷新
        </el-button>
      </div>

      <el-table
        v-loading="loading"
        :data="groups"
        stripe
        row-key="id"
        :row-class-name="groupRowClass"
      >
        <el-table-column label="显示名称 / Key" min-width="210" fixed="left">
          <template #default="{ row }">
            <div class="group-name">
              <el-icon v-if="row.eligibleMemberCount === 0" class="warning-icon">
                <WarningFilled />
              </el-icon>
              <span>{{ row.displayName }}</span>
            </div>
            <code class="model-key">{{ row.groupKey }}</code>
          </template>
        </el-table-column>
        <el-table-column label="类型" width="76">
          <template #default="{ row }">
            <el-tag size="small" effect="plain">{{ typeText(row.modelType) }}</el-tag>
          </template>
        </el-table-column>
        <el-table-column label="作用域" min-width="120">
          <template #default="{ row }">
            <el-tag :type="row.global ? 'info' : 'primary'" size="small" effect="plain">
              {{ scopeText(row) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column label="状态" width="74">
          <template #default="{ row }">
            <el-tag :type="row.status === 'ACTIVE' ? 'success' : 'info'" size="small">
              {{ statusText(row.status) }}
            </el-tag>
          </template>
        </el-table-column>
        <el-table-column prop="sortOrder" label="展示顺序" width="80" align="center" />
        <el-table-column label="排序模式" width="116">
          <template #default="{ row }">{{ orderingText(row.orderingMode) }}</template>
        </el-table-column>
        <el-table-column label="成员 / 可执行" width="150" align="center">
          <template #default="{ row }">
            <div v-if="row.eligibleMemberCount === 0" class="eligible-warning">
              <el-tag type="danger" size="small"> {{ row.memberCount }} / 0 · 前台不可见 </el-tag>
              <span>至少启用一个可执行成员</span>
            </div>
            <span v-else class="eligible-count">
              {{ row.memberCount }} / {{ row.eligibleMemberCount }}
            </span>
          </template>
        </el-table-column>
        <el-table-column label="操作" width="160" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click="openDetail(row)">详情</el-button>
            <el-button link type="primary" @click="openEdit(row)">编辑</el-button>
            <el-button link type="danger" @click="removeGroup(row)">删除</el-button>
          </template>
        </el-table-column>
        <template #empty>
          <el-empty description="暂无符合条件的模型版本组" />
        </template>
      </el-table>
    </el-card>

    <el-dialog
      v-model="groupDialogVisible"
      :title="editingGroup ? '编辑版本组' : '新建版本组'"
      width="min(660px, calc(100vw - 24px))"
      destroy-on-close
      append-to-body
    >
      <el-form label-position="top" @submit.prevent="submitGroup">
        <div class="form-grid">
          <el-form-item label="版本组 Key" required>
            <el-input
              v-model="groupForm.groupKey"
              maxlength="128"
              show-word-limit
              placeholder="例如 gpt-image-2.0"
            />
            <p class="form-hint">
              这是用户前台提交的稳定标识。已有成员时修改会影响已缓存或已提交旧 key 的调用方。
            </p>
          </el-form-item>
          <el-form-item label="显示名称" required>
            <el-input
              v-model="groupForm.displayName"
              maxlength="128"
              show-word-limit
              placeholder="例如 GPT-Image-2.0"
            />
          </el-form-item>
        </div>
        <div class="form-grid">
          <el-form-item label="作用域">
            <el-select v-model="groupForm.siteId" clearable placeholder="全局（不绑定站点）">
              <el-option
                v-for="site in sites"
                :key="site.id"
                :label="`${site.displayName || site.siteKey} (#${site.id})`"
                :value="site.id"
              />
            </el-select>
            <p class="form-hint">留空表示全局组；全局组只能加入全局模型。</p>
          </el-form-item>
          <el-form-item label="模型类型" required>
            <el-select v-model="groupForm.modelType">
              <el-option
                v-for="item in MODEL_TYPE_OPTIONS"
                :key="item.value"
                :label="item.label"
                :value="item.value"
              />
            </el-select>
          </el-form-item>
        </div>
        <div class="form-grid">
          <el-form-item label="状态" required>
            <el-select v-model="groupForm.status">
              <el-option label="启用" value="ACTIVE" />
              <el-option label="停用" value="DISABLED" />
            </el-select>
          </el-form-item>
          <el-form-item label="展示顺序" required>
            <el-input-number
              v-model="groupForm.sortOrder"
              :min="0"
              :max="100000"
              :step="1"
              step-strictly
              style="width: 100%"
            />
            <p class="form-hint">非负整数，数值越小越靠前。</p>
          </el-form-item>
        </div>

        <template v-if="isVideoGroup">
          <el-divider content-position="left">生成时长（前台据此渲染）</el-divider>

          <el-form-item label="时长声明">
            <el-radio-group v-model="groupForm.durationMode" @change="onGroupDurationModeChange">
              <el-radio :value="null">按成员自动取交集</el-radio>
              <el-radio value="range">连续区间</el-radio>
              <el-radio value="set">离散档位</el-radio>
            </el-radio-group>
            <p class="form-hint">
              组里的成员可以互相顶替，但时长不一定一致：seedance-2.0 多数成员收 4–15 秒，而
              <code>fast-GT</code> 只做 10/15。取交集会让整组只能选 10/15；
              在这里写死对外时长，就能保留那些成员的同时把 4–15 开放给前台。
            </p>
          </el-form-item>

          <div v-if="groupForm.durationMode === 'range'" class="form-grid">
            <el-form-item label="最短时长（秒）">
              <el-input-number
                v-model="groupForm.durationMin"
                :min="MIN_VIDEO_DURATION"
                :max="MAX_VIDEO_DURATION"
                :step="1"
                step-strictly
                style="width: 100%"
              />
            </el-form-item>
            <el-form-item label="最长时长（秒）">
              <el-input-number
                v-model="groupForm.durationMax"
                :min="MIN_VIDEO_DURATION"
                :max="MAX_VIDEO_DURATION"
                :step="1"
                step-strictly
                style="width: 100%"
              />
            </el-form-item>
          </div>

          <el-form-item v-else-if="groupForm.durationMode === 'set'" label="可选时长（秒）">
            <el-select
              v-model="groupForm.durationOptions"
              multiple
              filterable
              allow-create
              default-first-option
              placeholder="输入秒数后回车，可填多档，如 10、15"
              style="width: 100%"
            >
              <el-option
                v-for="second in GROUP_DURATION_PRESETS"
                :key="second"
                :label="`${second} 秒`"
                :value="second"
              />
            </el-select>
            <p class="form-hint">
              只有列出的秒数合法。当前：
              {{ groupForm.durationOptions.length
                ? groupForm.durationOptions.join(' / ') + ' 秒'
                : '未填' }}
            </p>
          </el-form-item>
        </template>

        <el-alert
          v-if="editingGroup && editingGroup.memberCount > 0"
          type="warning"
          :closable="false"
          show-icon
          title="该组已有成员"
        >
          <template #default>
            修改 key、站点或类型都会在保存前再次确认；后端还会校验现有成员是否仍满足规则。
          </template>
        </el-alert>
      </el-form>

      <template #footer>
        <el-button @click="groupDialogVisible = false">取消</el-button>
        <el-button type="primary" :loading="groupSubmitting" @click="submitGroup">
          {{ editingGroup ? '保存' : '创建' }}
        </el-button>
      </template>
    </el-dialog>

    <el-dialog
      v-model="detailVisible"
      title="版本组详情"
      width="min(1180px, calc(100vw - 20px))"
      destroy-on-close
      append-to-body
      @closed="closeDetail"
    >
      <div v-loading="detailLoading" class="detail-body">
        <template v-if="detail">
          <el-descriptions :column="3" border size="small" class="group-summary">
            <el-descriptions-item label="显示名称">
              {{ detail.displayName }}
            </el-descriptions-item>
            <el-descriptions-item label="版本组 Key">
              <code>{{ detail.groupKey }}</code>
            </el-descriptions-item>
            <el-descriptions-item label="模型类型">
              {{ typeText(detail.modelType) }}
            </el-descriptions-item>
            <el-descriptions-item label="作用域">
              {{ scopeText(detail) }}
            </el-descriptions-item>
            <el-descriptions-item label="状态">
              <el-tag :type="detail.status === 'ACTIVE' ? 'success' : 'info'" size="small">
                {{ statusText(detail.status) }}
              </el-tag>
            </el-descriptions-item>
            <el-descriptions-item label="排序模式">
              {{ orderingText(detail.orderingMode) }}
            </el-descriptions-item>
            <el-descriptions-item label="成员统计">
              {{ detail.memberCount }} 个成员，{{ detail.eligibleMemberCount }} 个可执行
            </el-descriptions-item>
            <el-descriptions-item label="创建时间">
              {{ formatDate(detail.createdAt) }}
            </el-descriptions-item>
            <el-descriptions-item label="更新时间">
              {{ formatDate(detail.updatedAt) }}
            </el-descriptions-item>
          </el-descriptions>

          <el-alert
            v-if="detail.eligibleMemberCount === 0"
            class="detail-alert"
            type="error"
            :closable="false"
            show-icon
            title="当前没有可执行成员，前台不会展示这个版本组"
          >
            <template #default>
              即使组状态为启用，也需要至少一个已启用、类型/作用域匹配且上游可用的成员。
            </template>
          </el-alert>

          <div class="member-toolbar">
            <div>
              <strong>组成员与降级顺序</strong>
              <p v-if="isCustomOrder">拖拽行可调整顺序，保存时会提交全部成员（包括已停用成员）。</p>
              <p v-else>当前按有效价格从低到高只读展示，点击“自定义排序”后可拖拽调整。</p>
            </div>
            <div class="member-toolbar__actions">
              <el-button :loading="candidateLoading" @click="openCandidates">
                <el-icon><Plus /></el-icon>
                添加成员
              </el-button>
              <el-button
                v-if="detail.orderingMode !== 'CUSTOM'"
                :type="customOrderEditing ? 'primary' : 'default'"
                :plain="customOrderEditing"
                @click="toggleCustomOrderEditing"
              >
                {{ customOrderEditing ? '退出自定义排序' : '自定义排序' }}
              </el-button>
              <el-button
                v-if="detail.orderingMode === 'CUSTOM'"
                :loading="reorderSaving"
                @click="restorePriceOrder"
              >
                恢复价格顺序
              </el-button>
              <el-button :loading="detailLoading" @click="loadDetail(detail.id)">
                <el-icon><Refresh /></el-icon>
                刷新
              </el-button>
            </div>
          </div>

          <div v-if="memberSelection.length" class="member-selection-bar">
            <span class="member-selection-bar__text">
              已选择 <strong>{{ memberSelection.length }}</strong> 个成员
            </span>
            <div class="member-selection-bar__actions">
              <el-button
                size="small"
                type="primary"
                plain
                :loading="memberBatchSaving"
                @click="batchSetMemberEnabled(true)"
              >
                批量启用
              </el-button>
              <el-button
                size="small"
                plain
                :loading="memberBatchSaving"
                @click="batchSetMemberEnabled(false)"
              >
                批量停用
              </el-button>
              <el-button
                size="small"
                type="danger"
                plain
                :loading="memberBatchSaving"
                @click="batchRemoveMembers"
              >
                批量移除
              </el-button>
              <el-button size="small" @click="clearMemberSelection">取消选择</el-button>
            </div>
          </div>

          <div class="member-table">
            <div class="member-grid member-grid--head">
              <span class="select-cell">
                <el-checkbox
                  :model-value="allMembersSelected"
                  :indeterminate="memberSelectionIndeterminate"
                  :disabled="!memberOrder.length || memberBatchSaving"
                  aria-label="全选成员"
                  @change="toggleSelectAllMembers(Boolean($event))"
                />
              </span>
              <span>{{ isCustomOrder ? '排序' : '序号' }}</span>
              <span>模型</span>
              <span>厂商 / 路由</span>
              <span>状态</span>
              <span
                title="New API 实际计费单价（USD）：按 token 计费显示 输入 / 输出 / 每百万 tokens，按次计费显示每次价格"
              >
                有效价格
              </span>
              <span>启用</span>
              <span>可执行状态</span>
              <span>操作</span>
            </div>
            <div
              v-for="(member, index) in memberOrder"
              :key="member.modelId"
              class="member-grid member-row"
              :class="{
                'member-row--disabled': !member.enabled,
                'member-row--selected': memberSelection.includes(member.modelId),
                'member-row--dragging': draggingIndex === index,
                'member-row--over': dragOverIndex === index && draggingIndex !== index,
              }"
              :draggable="canDragMembers"
              @dragstart="startMemberDrag(index, $event)"
              @dragover="overMember(index, $event)"
              @drop="dropMember(index, $event)"
              @dragend="resetDragState"
            >
              <span class="select-cell">
                <el-checkbox
                  :model-value="memberSelection.includes(member.modelId)"
                  :disabled="memberBatchSaving"
                  :aria-label="`选择 ${member.modelName}`"
                  @change="toggleMemberSelection(member.modelId, Boolean($event))"
                />
              </span>
              <span class="drag-cell">
                <span v-if="isCustomOrder" class="drag-handle" title="拖拽排序">
                  <i /><i /><i /><i /><i /><i />
                </span>
                <span v-else>{{ index + 1 }}</span>
              </span>
              <span class="cell-stack model-cell">
                <strong>{{ member.modelName }}</strong>
                <code>{{ member.modelKey }}</code>
                <small>模型 ID {{ member.modelId }} · {{ typeText(member.modelType) }}</small>
              </span>
              <span class="cell-stack route-cell">
                <span>{{ member.company || '-' }}</span>
                <code>{{ member.route || '-' }}</code>
                <small>{{ member.siteId == null ? '全局模型' : `站点 #${member.siteId}` }}</small>
              </span>
              <span class="status-cell">
                <el-tag
                  :type="member.status === 'ACTIVE' ? 'success' : 'info'"
                  size="small"
                  effect="plain"
                >
                  {{ statusText(member.status) }}
                </el-tag>
                <el-tag
                  class="member-tag"
                  :type="member.upstreamAvailable ? 'success' : 'danger'"
                  size="small"
                  effect="plain"
                >
                  {{ member.upstreamAvailable ? '上游可用' : '上游下线' }}
                </el-tag>
              </span>
              <span class="price-cell" :title="priceHint(member.pricing)">
                <small class="mobile-field-label">有效价格</small>
                {{ priceLabel(member.pricing) }}
              </span>
              <span class="enabled-cell">
                <small class="mobile-field-label">启用</small>
                <el-switch
                  :model-value="member.enabled"
                  :loading="memberSaving(member.modelId)"
                  inline-prompt
                  active-text="开"
                  inactive-text="关"
                  @change="toggleMember(member, $event)"
                />
              </span>
              <span class="eligible-cell-wrap">
                <small class="mobile-field-label">可执行状态</small>
                <el-tag v-if="member.eligible" type="success" size="small">可执行</el-tag>
                <div v-else class="ineligible-cell">
                  <el-tag type="danger" size="small">不可执行</el-tag>
                  <small>{{ memberReason(member) }}</small>
                </div>
              </span>
              <span class="actions-cell">
                <el-button link type="danger" @click="removeMember(member)">移除</el-button>
              </span>
            </div>
            <el-empty v-if="!memberOrder.length" description="版本组还没有成员" />
          </div>
        </template>
      </div>
    </el-dialog>

    <el-dialog
      v-model="candidateVisible"
      title="添加组成员"
      width="min(920px, calc(100vw - 20px))"
      append-to-body
    >
      <el-alert type="info" :closable="false" show-icon class="candidate-alert">
        <template #default>
          候选只包含启用且上游可用的同类型模型。全局组仅显示全局模型；站点组可显示全局模型或本站模型。
        </template>
      </el-alert>
      <div class="candidate-search">
        <el-input
          v-model="candidateKeyword"
          placeholder="搜索模型名称、key、厂商、路由或模型 ID"
          clearable
          class="candidate-search__input"
        >
          <template #prefix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>
        <span class="candidate-search__count">
          <template v-if="candidateKeywordActive">
            匹配 {{ filteredCandidates.length }} / {{ candidates.length }}
          </template>
          <template v-else>共 {{ candidates.length }} 个候选</template>
        </span>
      </div>
      <div v-loading="candidateLoading" class="candidate-list">
        <article
          v-for="candidate in filteredCandidates"
          :key="candidate.modelId"
          class="candidate-item"
        >
          <header class="candidate-item__head">
            <div class="cell-stack">
              <strong>{{ candidate.modelName }}</strong>
              <code>{{ candidate.modelKey }}</code>
              <small> #{{ candidate.modelId }} · {{ typeText(candidate.modelType) }} </small>
            </div>
            <el-button v-if="isJoined(candidate.modelId)" size="small" disabled> 已加入 </el-button>
            <el-button
              v-else
              size="small"
              type="primary"
              :loading="addingModelId === candidate.modelId"
              @click="addCandidate(candidate)"
            >
              加入
            </el-button>
          </header>
          <div class="candidate-item__meta">
            <span>
              <small>厂商 / 路由</small>
              <strong>{{ candidate.company || '-' }}</strong>
              <code>{{ candidate.route || '-' }}</code>
            </span>
            <span>
              <small>作用域</small>
              <el-tag :type="candidate.global ? 'info' : 'primary'" size="small" effect="plain">
                {{ candidate.global ? '全局' : `站点 #${candidate.siteId}` }}
              </el-tag>
            </span>
            <span :title="priceHint(candidate.pricing)">
              <small>有效价格</small>
              <strong>{{ priceLabel(candidate.pricing) }}</strong>
            </span>
            <span
              class="upstream-group-cell"
              :title="upstreamGroupsTitle(candidate.upstreamGroups)"
            >
              <small>上游分组</small>
              <div v-if="candidate.upstreamGroups?.length" class="tag-list">
                <el-tag
                  v-for="group in candidate.upstreamGroups"
                  :key="group"
                  size="small"
                  effect="plain"
                  :type="group === 'default' ? 'info' : 'warning'"
                >
                  {{ group }}
                </el-tag>
              </div>
              <strong v-else class="muted">未收录</strong>
            </span>
          </div>
          <div class="candidate-item__capabilities">
            <small>能力</small>
            <div class="tag-list">
              <el-tag v-if="candidate.thinking" size="small" effect="plain">思考</el-tag>
              <el-tag v-if="candidate.supportsVision" size="small" effect="plain">视觉</el-tag>
              <el-tag v-if="candidate.supportsTools" size="small" effect="plain">工具</el-tag>
              <span
                v-if="!candidate.thinking && !candidate.supportsVision && !candidate.supportsTools"
                class="muted"
              >
                无额外能力
              </span>
            </div>
          </div>
        </article>
        <el-empty
          v-if="!candidateLoading && !filteredCandidates.length"
          :description="
            candidateKeywordActive ? '没有匹配的候选模型，换个关键词试试' : '没有可加入的候选模型'
          "
        >
          <el-button v-if="candidateKeywordActive" size="small" @click="candidateKeyword = ''">
            清空搜索
          </el-button>
        </el-empty>
      </div>
      <template #footer>
        <el-button @click="candidateVisible = false">关闭</el-button>
        <el-button :loading="candidateLoading" @click="loadCandidates()">刷新候选</el-button>
      </template>
    </el-dialog>
  </div>
</template>

<style scoped>
.admin-page {
  padding: 22px;
}

.admin-page__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  margin-bottom: 16px;
}

.admin-page__head h1 {
  font-size: 18px;
  font-weight: 700;
  color: #1f2937;
}

.admin-page__head p {
  max-width: 820px;
  margin-top: 4px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #94a3b8;
}

.admin-page__head code {
  color: #64748b;
}

.admin-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}

.admin-toolbar__type {
  width: 124px;
}

.admin-toolbar__site {
  width: 210px;
}

.admin-toolbar__spacer {
  flex: 1;
}

.scope-filter {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  color: #475569;
  font-size: 13px;
  white-space: nowrap;
}

.group-name {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-weight: 600;
  color: #334155;
}

.warning-icon {
  flex: none;
  color: #e6a23c;
}

.model-key,
.cell-stack code {
  display: block;
  max-width: 100%;
  overflow: hidden;
  color: #64748b;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.eligible-warning {
  display: inline-flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
}

.eligible-warning span {
  color: #b45309;
  font-size: 11px;
  line-height: 1.35;
}

.eligible-count {
  color: #047857;
  font-weight: 700;
}

:deep(.fallback-row--warning > td) {
  background: #fffaf0 !important;
}

.form-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 0 14px;
}

.form-hint {
  margin: 6px 0 0;
  font-size: 12px;
  line-height: 1.5;
  color: #94a3b8;
}

.detail-body {
  min-height: 180px;
}

.group-summary {
  margin-bottom: 16px;
}

.detail-alert {
  margin-bottom: 16px;
}

.member-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 10px;
  padding: 12px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #f8fafc;
}

.member-toolbar strong {
  color: #334155;
  font-size: 14px;
}

.member-toolbar p {
  margin-top: 3px;
  color: #94a3b8;
  font-size: 12px;
}

.member-toolbar__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}

.member-table {
  overflow-x: auto;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
}

.member-grid {
  display: grid;
  grid-template-columns:
    36px 52px minmax(205px, 1.35fr) minmax(165px, 1fr) 110px 122px 72px
    minmax(180px, 1.25fr) 76px;
  min-width: 1046px;
  align-items: center;
  gap: 10px;
}

.select-cell {
  display: flex;
  align-items: center;
  justify-content: center;
}

.member-grid--head {
  min-height: 40px;
  padding: 0 13px;
  background: #f8fafc;
  color: #64748b;
  font-size: 12px;
  font-weight: 600;
}

.member-row {
  min-height: 88px;
  padding: 10px 13px;
  border-top: 1px solid #eef2f7;
  background: #fff;
  transition:
    background 0.15s ease,
    opacity 0.15s ease;
}

.member-row[draggable='true'] {
  cursor: move;
}

.member-row--disabled {
  background: #f8fafc;
}

.member-row--selected {
  background: #f0f7ff;
}

.member-selection-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 10px;
  padding: 8px 12px;
  border: 1px solid #dbeafe;
  border-radius: 8px;
  background: #f0f7ff;
}

.member-selection-bar__text {
  color: #475569;
  font-size: 12.5px;
}

.member-selection-bar__text strong {
  color: #1d4ed8;
  font-size: 13px;
}

.member-selection-bar__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.member-row--dragging {
  opacity: 0.45;
}

.member-row--over {
  background: #eff6ff;
  box-shadow: inset 0 2px 0 #3b82f6;
}

.drag-cell {
  display: flex;
  align-items: center;
  justify-content: center;
  color: #94a3b8;
}

.mobile-field-label {
  display: none;
}

.drag-handle {
  display: grid;
  grid-template-columns: repeat(2, 3px);
  gap: 3px;
  cursor: grab;
}

.drag-handle i {
  width: 3px;
  height: 3px;
  border-radius: 50%;
  background: currentColor;
}

.cell-stack {
  display: flex;
  flex-direction: column;
  min-width: 0;
  gap: 2px;
  line-height: 1.45;
}

.cell-stack strong {
  overflow: hidden;
  color: #334155;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-stack small,
.ineligible-cell small {
  color: #94a3b8;
  font-size: 11px;
  line-height: 1.4;
}

.member-tag {
  margin-top: 5px;
}

.price-cell {
  color: #334155;
  font-variant-numeric: tabular-nums;
  line-height: 1.45;
}

.ineligible-cell {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 4px;
}

.tag-list {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.muted {
  color: #94a3b8;
}

.candidate-alert {
  margin-bottom: 14px;
}

.candidate-search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}

.candidate-search__input {
  flex: 1 1 260px;
  max-width: 380px;
}

.candidate-search__count {
  color: #94a3b8;
  font-size: 12px;
  white-space: nowrap;
}

.candidate-list {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
  max-height: 520px;
  min-height: 150px;
  overflow-y: auto;
}

.candidate-item {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
  padding: 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
}

.candidate-item__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.candidate-item__head .cell-stack {
  flex: 1;
}

.candidate-item__meta {
  display: grid;
  grid-template-columns: minmax(0, 1.5fr) minmax(80px, 0.7fr) minmax(70px, 0.6fr);
  gap: 10px;
  padding-top: 9px;
  border-top: 1px solid #eef2f7;
}

/* 上游分组可以多个，独佔一行避免把「厂商 / 路由」挤成一条线 */
.upstream-group-cell {
  grid-column: 1 / -1;
}

.candidate-item__meta > span {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-width: 0;
}

.candidate-item__meta small,
.candidate-item__capabilities > small {
  color: #94a3b8;
  font-size: 11px;
}

.candidate-item__meta strong {
  color: #334155;
  font-size: 12px;
}

.candidate-item__meta code {
  display: block;
  max-width: 100%;
  overflow: hidden;
  color: #64748b;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.candidate-item__capabilities {
  display: flex;
  align-items: center;
  gap: 8px;
}

@media (max-width: 760px) {
  .admin-page {
    padding: 14px;
  }

  .admin-page__head {
    flex-direction: column;
  }

  .admin-toolbar__type,
  .admin-toolbar__site {
    width: 100%;
  }

  .admin-toolbar__spacer {
    display: none;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }

  .member-toolbar {
    flex-direction: column;
  }

  .member-toolbar__actions {
    justify-content: flex-start;
  }

  .group-summary {
    margin-bottom: 12px;
  }

  :deep(.group-summary .el-descriptions__table) {
    display: block;
    width: 100%;
    table-layout: auto;
  }

  :deep(.group-summary .el-descriptions__table tbody) {
    display: block;
  }

  :deep(.group-summary .el-descriptions__table tr) {
    display: grid;
    grid-template-columns: 92px minmax(0, 1fr);
  }

  :deep(.group-summary .el-descriptions__table th),
  :deep(.group-summary .el-descriptions__table td) {
    display: block;
    width: auto;
    min-width: 0;
    padding: 8px 10px;
    border: 0;
    border-bottom: 1px solid #e2e8f0;
    font-size: 12px;
    line-height: 1.5;
    overflow-wrap: anywhere;
    vertical-align: top;
  }

  :deep(.group-summary .el-descriptions__table th) {
    color: #64748b;
    font-weight: 600;
    text-align: left;
    white-space: normal;
  }

  :deep(.group-summary .el-descriptions__table td) {
    color: #334155;
  }

  :deep(.group-summary .el-descriptions__table tr:last-child th),
  :deep(.group-summary .el-descriptions__table tr:last-child td) {
    border-bottom: 0;
  }

  .member-table {
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-x: visible;
    border: 0;
    border-radius: 0;
  }

  .member-grid {
    min-width: 0;
  }

  .member-grid--head {
    display: none;
  }

  .member-row {
    grid-template-areas:
      'drag model select'
      'drag route route'
      'drag status price'
      'drag enabled eligible'
      'drag actions actions';
    grid-template-columns: 26px minmax(0, 1fr) auto;
    align-items: start;
    gap: 8px 10px;
    min-height: 0;
    padding: 12px;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
  }

  .select-cell {
    grid-area: select;
    justify-content: flex-end;
  }

  .drag-cell {
    grid-area: drag;
    align-self: stretch;
    align-items: flex-start;
    justify-content: flex-start;
    padding-top: 3px;
  }

  .model-cell {
    grid-area: model;
  }

  .route-cell {
    grid-area: route;
    padding-top: 7px;
    border-top: 1px solid #eef2f7;
  }

  .status-cell {
    grid-area: status;
  }

  .price-cell {
    grid-area: price;
    text-align: right;
  }

  .enabled-cell {
    display: flex;
    grid-area: enabled;
    align-items: center;
    gap: 8px;
  }

  .eligible-cell-wrap {
    display: flex;
    grid-area: eligible;
    flex-direction: column;
    align-items: flex-end;
    gap: 4px;
    text-align: right;
  }

  .actions-cell {
    display: flex;
    grid-area: actions;
    justify-content: flex-end;
    padding-top: 7px;
    border-top: 1px solid #eef2f7;
  }

  .mobile-field-label {
    display: block;
    color: #94a3b8;
    font-size: 11px;
    font-weight: 400;
  }

  .cell-stack strong,
  .cell-stack code {
    white-space: normal;
    overflow-wrap: anywhere;
  }

  .candidate-list {
    grid-template-columns: 1fr;
    max-height: none;
  }
}
</style>
