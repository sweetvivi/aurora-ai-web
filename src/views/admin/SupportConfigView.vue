<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import {
  COMMERCE_ASSET_ACCEPT,
  uploadCommerceAsset,
} from '@/api/commerceAdmin'
import {
  fetchSupportConfig,
  fetchSupportPlatformModels,
  updateSupportConfig,
  type SupportBotConfig,
  type SupportPlatformModelItem,
} from '@/api/supportAdmin'
import { toUserMessage } from '@/utils/backendError'
import { resolveMediaUrl } from '@/utils/mediaUrl'

const loading = ref(false)
const saving = ref(false)
const pullingModels = ref(false)
const iconUploading = ref(false)
const iconInput = ref<HTMLInputElement | null>(null)
/** 用平台 Key 从上游拉到的模型列表 */
const platformModels = ref<SupportPlatformModelItem[]>([])
/** 服务端是否已存有平台 Key（原文不回显） */
const platformApiKeySet = ref(false)
/** 本次要写入的新 Key；空=不改；点「清除」会显式提交空串 */
const platformApiKeyInput = ref('')
const clearPlatformApiKey = ref(false)

type WeekKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
type TimeSlot = { start: string; end: string }
type DaySchedule = { key: WeekKey; label: string; enabled: boolean; slots: TimeSlot[] }

const WEEK_META: Array<{ key: WeekKey; label: string }> = [
  { key: 'mon', label: '周一' },
  { key: 'tue', label: '周二' },
  { key: 'wed', label: '周三' },
  { key: 'thu', label: '周四' },
  { key: 'fri', label: '周五' },
  { key: 'sat', label: '周六' },
  { key: 'sun', label: '周日' },
]

const DEFAULT_SLOT: TimeSlot = { start: '09:00', end: '18:00' }

function createDefaultWeekSchedule(): DaySchedule[] {
  return WEEK_META.map((day) => ({
    key: day.key,
    label: day.label,
    enabled: day.key !== 'sat' && day.key !== 'sun',
    slots:
      day.key === 'sat' || day.key === 'sun'
        ? []
        : [
            { start: '09:00', end: '12:00' },
            { start: '13:30', end: '18:00' },
          ],
  }))
}

function normalizeClock(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const match = value.trim().match(/^(\d{1,2}):(\d{2})$/)
  if (!match) return fallback
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return fallback
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

function parseSlots(raw: unknown): TimeSlot[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => {
      if (!Array.isArray(item) || item.length < 2) return null
      return {
        start: normalizeClock(item[0], '09:00'),
        end: normalizeClock(item[1], '18:00'),
      }
    })
    .filter((item): item is TimeSlot => Boolean(item))
}

function parseHumanSchedule(json: string): {
  days: DaySchedule[]
  holidays: string[]
  holidayOverrides: Record<string, string[][]>
} {
  const days = createDefaultWeekSchedule()
  let holidays: string[] = []
  let holidayOverrides: Record<string, string[][]> = {}
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>
    const weeks =
      parsed.weeks && typeof parsed.weeks === 'object'
        ? (parsed.weeks as Record<string, unknown>)
        : {}
    for (const day of days) {
      const slots = parseSlots(weeks[day.key])
      day.slots = slots
      day.enabled = slots.length > 0
    }
    if (Array.isArray(parsed.holidays)) {
      holidays = parsed.holidays
        .filter((item): item is string => typeof item === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(item))
        .slice()
        .sort()
    }
    if (parsed.holiday_overrides && typeof parsed.holiday_overrides === 'object') {
      holidayOverrides = parsed.holiday_overrides as Record<string, string[][]>
    }
  } catch {
    // keep defaults
  }
  return { days, holidays, holidayOverrides }
}

function serializeHumanSchedule(
  days: DaySchedule[],
  holidayList: string[],
  overrides: Record<string, string[][]>,
): string {
  const weeks: Record<WeekKey, Array<[string, string]>> = {
    mon: [],
    tue: [],
    wed: [],
    thu: [],
    fri: [],
    sat: [],
    sun: [],
  }
  for (const day of days) {
    weeks[day.key] = day.enabled
      ? day.slots.map((slot) => [
          normalizeClock(slot.start, '09:00'),
          normalizeClock(slot.end, '18:00'),
        ])
      : []
  }
  return JSON.stringify(
    {
      weeks,
      holidays: holidayList.slice().sort(),
      holiday_overrides: overrides,
    },
    null,
    2,
  )
}

const weekSchedule = ref<DaySchedule[]>(createDefaultWeekSchedule())
const holidayDates = ref<string[]>([])
const holidayOverrides = ref<Record<string, string[][]>>({})
const holidayPicker = ref('')
let syncingSchedule = false

const DEFAULT_HUMAN_SCHEDULE = serializeHumanSchedule(
  createDefaultWeekSchedule(),
  [],
  {},
)

const form = reactive({
  enabled: true,
  onlineMode: 'ALWAYS',
  timezone: 'Asia/Shanghai',
  welcomeTitle: '',
  welcomeDescription: '',
  homeTitle: '',
  brandName: '',
  brandColor: '#1677ff',
  platformBaseUrl: '',
  platformModelKey: '',
  agentName: '',
  agentIconUrl: '',
  systemPrompt: '',
  chatPrologue: '',
  humanEnabled: false,
  humanTimezone: 'Asia/Shanghai',
  humanScheduleJson: DEFAULT_HUMAN_SCHEDULE,
  humanOfflineMessage: '人工客服当前不在服务时间，请留言，我们将在 {next_open} 后处理。',
  humanBusyMessage: '客服暂时全忙，已为你排队，请稍候。',
  humanMaxConcurrentDefault: 3,
  reopenToAiOnClose: true,
  queueEtaEnabled: true,
  /** 挂件底部快捷 FAQ 条数；0 不展示 */
  quickChipLimit: 3,
})

function applyScheduleToEditors(json: string) {
  syncingSchedule = true
  const parsed = parseHumanSchedule(json)
  weekSchedule.value = parsed.days
  holidayDates.value = parsed.holidays
  holidayOverrides.value = parsed.holidayOverrides
  form.humanScheduleJson = serializeHumanSchedule(
    parsed.days,
    parsed.holidays,
    parsed.holidayOverrides,
  )
  syncingSchedule = false
}

function syncEditorsToForm() {
  if (syncingSchedule) return
  form.humanScheduleJson = serializeHumanSchedule(
    weekSchedule.value,
    holidayDates.value,
    holidayOverrides.value,
  )
}

watch([weekSchedule, holidayDates], syncEditorsToForm, { deep: true })

function toggleDay(day: DaySchedule, enabled: boolean) {
  day.enabled = enabled
  if (enabled && day.slots.length === 0) {
    day.slots.push({ ...DEFAULT_SLOT })
  }
  if (!enabled) {
    day.slots = []
  }
}

function onDaySwitchChangeByKey(dayKey: WeekKey, value: boolean | string | number) {
  const day = weekSchedule.value.find((item) => item.key === dayKey)
  if (!day) return
  toggleDay(day, Boolean(value))
}

function onHolidayPickerChange(value: string | Date | null | undefined) {
  if (!value) return
  addHolidayDate(typeof value === 'string' ? value : String(value))
}

function addSlot(day: DaySchedule) {
  if (!day.enabled) {
    day.enabled = true
  }
  const last = day.slots[day.slots.length - 1]
  day.slots.push({
    start: last?.end || '09:00',
    end: last?.end === '18:00' ? '21:00' : '18:00',
  })
}

function removeSlot(day: DaySchedule, index: number) {
  day.slots.splice(index, 1)
  if (day.slots.length === 0) {
    day.enabled = false
  }
}

function copyMondayToWeekdays() {
  const monday = weekSchedule.value.find((day) => day.key === 'mon')
  if (!monday) return
  const template = monday.enabled
    ? monday.slots.map((slot) => ({ ...slot }))
    : []
  for (const day of weekSchedule.value) {
    if (day.key === 'sat' || day.key === 'sun' || day.key === 'mon') continue
    day.enabled = monday.enabled
    day.slots = template.map((slot) => ({ ...slot }))
  }
  ElMessage.success('已将周一班次复制到周二至周五')
}

function applyWorkdayPreset() {
  for (const day of weekSchedule.value) {
    if (day.key === 'sat' || day.key === 'sun') {
      day.enabled = false
      day.slots = []
    } else {
      day.enabled = true
      day.slots = [{ start: '09:00', end: '18:00' }]
    }
  }
}

function applyAlwaysOnPreset() {
  for (const day of weekSchedule.value) {
    day.enabled = true
    day.slots = [{ start: '00:00', end: '23:59' }]
  }
}

function addHolidayDate(value: string) {
  if (!value) return
  if (!holidayDates.value.includes(value)) {
    holidayDates.value = [...holidayDates.value, value].sort()
  }
  holidayPicker.value = ''
}

function removeHolidayDate(value: string) {
  holidayDates.value = holidayDates.value.filter((item) => item !== value)
  const next = { ...holidayOverrides.value }
  delete next[value]
  holidayOverrides.value = next
  syncEditorsToForm()
}

function validateHumanSchedule(): string | null {
  for (const day of weekSchedule.value) {
    if (!day.enabled) continue
    if (day.slots.length === 0) {
      return `${day.label}已开启，请至少添加一个时段`
    }
    for (const slot of day.slots) {
      if (!slot.start || !slot.end) {
        return `${day.label}存在未填写完整的时段`
      }
      if (slot.start >= slot.end) {
        return `${day.label}时段 ${slot.start}-${slot.end} 无效，结束时间需晚于开始时间`
      }
    }
  }
  return null
}

const modelBound = computed(() => Boolean(form.platformModelKey.trim()))
const modelHint = computed(() => {
  if (!modelBound.value) {
    return '尚未选择对话模型。请先填写基地址与平台 Key，点击「拉取模型」后选择一个，再保存。不会使用站点默认模型。'
  }
  if (
    platformModels.value.length > 0 &&
    !platformModels.value.some((item) => item.id === form.platformModelKey)
  ) {
    return '当前已选模型不在本次拉取结果中，请重新拉取并选择后保存。'
  }
  return ''
})

onMounted(async () => {
  loading.value = true
  try {
    const config = await fetchSupportConfig()
    applyConfig(config)
    if (config.platformApiKeySet && config.platformBaseUrl) {
      await pullPlatformModels({ silent: true })
    }
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    loading.value = false
  }
})

function applyConfig(config: SupportBotConfig) {
  form.enabled = config.enabled
  form.onlineMode = config.onlineMode || 'ALWAYS'
  form.timezone = config.timezone || 'Asia/Shanghai'
  form.welcomeTitle = config.welcomeTitle
  form.welcomeDescription = config.welcomeDescription
  form.homeTitle = config.homeTitle
  form.brandName = config.brandName
  form.brandColor = config.brandColor
  form.platformBaseUrl = config.platformBaseUrl || ''
  form.platformModelKey = config.platformModelKey || ''
  form.agentName = config.agentName
  form.agentIconUrl = config.agentIconUrl || ''
  form.systemPrompt = config.systemPrompt
  form.chatPrologue = config.chatPrologue
  platformApiKeySet.value = Boolean(config.platformApiKeySet)
  platformApiKeyInput.value = ''
  clearPlatformApiKey.value = false
  form.humanEnabled = Boolean(config.humanEnabled)
  form.humanTimezone = config.humanTimezone || 'Asia/Shanghai'
  applyScheduleToEditors(config.humanScheduleJson?.trim() || DEFAULT_HUMAN_SCHEDULE)
  form.humanOfflineMessage =
    config.humanOfflineMessage ||
    '人工客服当前不在服务时间，请留言，我们将在 {next_open} 后处理。'
  form.humanBusyMessage = config.humanBusyMessage || '客服暂时全忙，已为你排队，请稍候。'
  form.humanMaxConcurrentDefault = config.humanMaxConcurrentDefault ?? 3
  form.reopenToAiOnClose = config.reopenToAiOnClose !== false
  form.queueEtaEnabled = config.queueEtaEnabled !== false
  form.quickChipLimit =
    typeof config.quickChipLimit === 'number' ? config.quickChipLimit : 3
}

async function pullPlatformModels(opts: { silent?: boolean } = {}) {
  if (!form.platformBaseUrl.trim()) {
    if (!opts.silent) ElMessage.warning('请先填写请求基地址')
    return
  }
  const typedKey = platformApiKeyInput.value.trim()
  if (!typedKey && !platformApiKeySet.value) {
    if (!opts.silent) ElMessage.warning('请先填写平台 API Key')
    return
  }
  if (clearPlatformApiKey.value && !typedKey) {
    if (!opts.silent) ElMessage.warning('已标记清除 Key，请先填写新 Key 再拉取')
    return
  }
  pullingModels.value = true
  try {
    const result = await fetchSupportPlatformModels({
      platformBaseUrl: form.platformBaseUrl.trim(),
      ...(typedKey ? { platformApiKey: typedKey } : {}),
    })
    platformModels.value = result.models ?? []
    if (!opts.silent) {
      ElMessage.success(
        platformModels.value.length
          ? `已拉取 ${platformModels.value.length} 个模型`
          : '上游未返回可用模型',
      )
    }
  } catch (error) {
    if (!opts.silent) ElMessage.error(toUserMessage(error, 'load'))
  } finally {
    pullingModels.value = false
  }
}

function markClearPlatformKey() {
  clearPlatformApiKey.value = true
  platformApiKeyInput.value = ''
}

function iconPreview(url: string) {
  return url ? resolveMediaUrl(url) : ''
}

function pickAgentIcon() {
  iconInput.value?.click()
}

async function onAgentIconPicked(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  iconUploading.value = true
  try {
    const asset = await uploadCommerceAsset(file)
    form.agentIconUrl = asset.url
    ElMessage.success('头像已上传，保存后前台生效')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'upload'))
  } finally {
    iconUploading.value = false
  }
}

function normalizeHumanScheduleJson(): string | null {
  syncEditorsToForm()
  const invalid = validateHumanSchedule()
  if (invalid) {
    throw new Error(invalid)
  }
  const raw = form.humanScheduleJson.trim()
  if (!raw) return null
  try {
    return JSON.stringify(JSON.parse(raw))
  } catch {
    throw new Error('人工班次格式无效，请检查后再保存')
  }
}

async function save() {
  saving.value = true
  try {
    let humanScheduleJson: string | null
    try {
      humanScheduleJson = normalizeHumanScheduleJson()
    } catch (error) {
      ElMessage.error(error instanceof Error ? error.message : '人工班次无效')
      return
    }
    if (form.enabled && !form.platformModelKey.trim()) {
      ElMessage.warning('启用客服前请先用平台 Key 拉取并选择对话模型')
      return
    }
    const payload: Parameters<typeof updateSupportConfig>[0] = {
      enabled: form.enabled,
      onlineMode: form.onlineMode,
      timezone: form.timezone,
      welcomeTitle: form.welcomeTitle,
      welcomeDescription: form.welcomeDescription,
      homeTitle: form.homeTitle,
      brandName: form.brandName,
      brandColor: form.brandColor,
      platformBaseUrl: form.platformBaseUrl.trim(),
      platformModelKey: form.platformModelKey.trim(),
      agentName: form.agentName,
      agentIconUrl: form.agentIconUrl.trim(),
      systemPrompt: form.systemPrompt,
      chatPrologue: form.chatPrologue,
      humanEnabled: form.humanEnabled,
      humanTimezone: form.humanTimezone,
      humanScheduleJson,
      humanOfflineMessage: form.humanOfflineMessage,
      humanBusyMessage: form.humanBusyMessage,
      humanMaxConcurrentDefault: form.humanMaxConcurrentDefault,
      reopenToAiOnClose: form.reopenToAiOnClose,
      queueEtaEnabled: form.queueEtaEnabled,
      quickChipLimit: form.quickChipLimit,
    }
    const typedKey = platformApiKeyInput.value.trim()
    if (clearPlatformApiKey.value) {
      payload.platformApiKey = ''
    } else if (typedKey) {
      payload.platformApiKey = typedKey
    }
    const updated = await updateSupportConfig(payload)
    applyConfig(updated)
    ElMessage.success('已保存客服配置')
  } catch (error) {
    ElMessage.error(toUserMessage(error, 'save'))
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="page" v-loading="loading">
    <header class="page-header">
      <div>
        <h1>客服机器人</h1>
        <p>
          配置站内悬浮挂件的人设、欢迎语、请求基地址与平台 API Key。对话模型必须用该 Key 从上游拉取后手选，不使用站点默认模型；费用记在平台 Key 上，不扣用户余额。
        </p>
      </div>
      <el-button type="primary" :loading="saving" @click="save">保存</el-button>
    </header>

    <el-form label-position="top" class="form">
      <el-form-item label="请求基地址" required>
        <el-input
          v-model="form.platformBaseUrl"
          maxlength="512"
          placeholder="例如 http://127.0.0.1:3000/v1 或 https://api.xxx.com/v1"
        />
        <p v-if="!form.platformBaseUrl.trim()" class="model-hint warn">
          必填。OpenAI 兼容上游根路径，一般带 <code>/v1</code>；不填则客服无法发起请求。
        </p>
        <p v-else class="model-hint ok">
          客服对话只走这里配置的基地址 + 下方平台 Key，不读环境变量。
        </p>
      </el-form-item>

      <el-form-item label="平台 API Key（客服专用）">
        <div class="icon-editor">
          <div class="icon-editor__row">
            <el-input
              v-model="platformApiKeyInput"
              type="password"
              show-password
              maxlength="2048"
              :placeholder="
                platformApiKeySet && !clearPlatformApiKey
                  ? '已配置（留空保存＝不修改）'
                  : '粘贴 New API / 上游平台令牌'
              "
              @input="clearPlatformApiKey = false"
            />
            <el-button
              v-if="platformApiKeySet && !clearPlatformApiKey"
              @click="markClearPlatformKey"
            >
              清除
            </el-button>
          </div>
          <p v-if="clearPlatformApiKey" class="model-hint warn">
            已标记清除，保存后客服将无法对话，直到重新填写 Key。
          </p>
          <p v-else-if="platformApiKeySet" class="model-hint ok">
            已配置平台 Key；费用记在该钥匙上，不扣终端用户余额。
          </p>
          <p v-else class="model-hint warn">
            尚未配置。请填写能调用下方绑定模型的平台令牌，否则前台客服无法回复。
          </p>
        </div>
      </el-form-item>

      <el-row :gutter="16">
        <el-col :md="8" :span="24">
          <el-form-item label="启用客服">
            <el-switch v-model="form.enabled" />
          </el-form-item>
        </el-col>
        <el-col :md="8" :span="24">
          <el-form-item label="在线模式">
            <el-select v-model="form.onlineMode" style="width: 100%">
              <el-option label="始终在线" value="ALWAYS" />
              <el-option label="按计划（scheduleJson）" value="SCHEDULED" />
            </el-select>
          </el-form-item>
        </el-col>
        <el-col :md="8" :span="24">
          <el-form-item label="时区">
            <el-input v-model="form.timezone" />
          </el-form-item>
        </el-col>
      </el-row>

      <el-row :gutter="16">
        <el-col :md="12" :span="24">
          <el-form-item label="挂件标题">
            <el-input v-model="form.homeTitle" />
          </el-form-item>
        </el-col>
        <el-col :md="12" :span="24">
          <el-form-item label="品牌名">
            <el-input v-model="form.brandName" />
          </el-form-item>
        </el-col>
      </el-row>

      <el-row :gutter="16">
        <el-col :md="12" :span="24">
          <el-form-item label="欢迎标题">
            <el-input v-model="form.welcomeTitle" />
          </el-form-item>
        </el-col>
        <el-col :md="12" :span="24">
          <el-form-item label="主题色">
            <el-input v-model="form.brandColor" />
          </el-form-item>
        </el-col>
      </el-row>

      <el-form-item label="欢迎说明">
        <el-input v-model="form.welcomeDescription" type="textarea" :rows="2" />
      </el-form-item>

      <el-row :gutter="16">
        <el-col :md="12" :span="24">
          <el-form-item label="机器人显示名">
            <el-input v-model="form.agentName" />
          </el-form-item>
        </el-col>
        <el-col :md="12" :span="24">
          <el-form-item label="对话模型（平台 Key 拉取）" required>
            <div class="icon-editor__row">
              <el-select
                v-model="form.platformModelKey"
                clearable
                filterable
                allow-create
                default-first-option
                placeholder="先拉取，再选择上游模型 id"
                style="flex: 1; min-width: 0"
              >
                <el-option
                  v-for="item in platformModels"
                  :key="item.id"
                  :label="item.ownedBy ? `${item.id}（${item.ownedBy}）` : item.id"
                  :value="item.id"
                />
              </el-select>
              <el-button :loading="pullingModels" @click="pullPlatformModels()">
                拉取模型
              </el-button>
            </div>
            <p v-if="modelHint" class="model-hint warn">{{ modelHint }}</p>
            <p v-else-if="form.platformModelKey" class="model-hint ok">
              当前绑定上游模型：{{ form.platformModelKey }}（不回退站点默认）
            </p>
          </el-form-item>
        </el-col>
      </el-row>

      <el-form-item label="AI 对话头像">
        <div class="icon-editor">
          <div class="icon-editor__row">
            <el-input
              v-model="form.agentIconUrl"
              maxlength="1024"
              placeholder="https://... 或 /media/commerce/…"
            />
            <el-button :loading="iconUploading" @click="pickAgentIcon">上传</el-button>
            <el-button v-if="form.agentIconUrl" @click="form.agentIconUrl = ''">清除</el-button>
          </div>
          <div v-if="form.agentIconUrl" class="icon-editor__preview">
            <img :src="iconPreview(form.agentIconUrl)" alt="AI 头像预览">
          </div>
          <p class="model-hint ok">
            用于悬浮入口、挂件顶栏与聊天气泡头像；未设置时入口用默认图标，气泡/顶栏显示名称首字。
            大模型对话页助手头像请到「站点 Logo → 对话助手头像」配置。
          </p>
        </div>
        <input
          ref="iconInput"
          type="file"
          class="sr-only"
          :accept="COMMERCE_ASSET_ACCEPT"
          @change="onAgentIconPicked"
        >
      </el-form-item>

      <el-form-item label="开场白（进线第一句）">
        <el-input v-model="form.chatPrologue" type="textarea" :rows="3" />
      </el-form-item>

      <el-form-item label="底部快捷 FAQ 条数">
        <el-input-number
          v-model="form.quickChipLimit"
          :min="0"
          :max="20"
          style="width: 160px"
        />
        <p class="model-hint ok">
          取「客服知识库 → FAQ」中已启用且排序靠前的问题；0 表示不展示快捷条，最多 20 条。
        </p>
      </el-form-item>

      <el-form-item label="系统提示词">
        <el-input v-model="form.systemPrompt" type="textarea" :rows="10" />
      </el-form-item>

      <h2 class="section-title">人工客服</h2>
      <p class="section-desc">
        与上方 AI 在线模式独立。启用后，用户可在挂件转人工；班次外进入同会话留言。坐席收件箱能力在后续批次交付。
      </p>

      <el-row :gutter="16">
        <el-col :md="8" :span="24">
          <el-form-item label="启用人工通道">
            <el-switch v-model="form.humanEnabled" />
          </el-form-item>
        </el-col>
        <el-col :md="8" :span="24">
          <el-form-item label="人工时区">
            <el-input v-model="form.humanTimezone" placeholder="Asia/Shanghai" />
          </el-form-item>
        </el-col>
        <el-col :md="8" :span="24">
          <el-form-item label="坐席默认并发">
            <el-input-number
              v-model="form.humanMaxConcurrentDefault"
              :min="1"
              :max="50"
              style="width: 100%"
            />
          </el-form-item>
        </el-col>
      </el-row>

      <el-row :gutter="16">
        <el-col :md="12" :span="24">
          <el-form-item label="结束人工后回到 AI">
            <el-switch v-model="form.reopenToAiOnClose" />
          </el-form-item>
        </el-col>
        <el-col :md="12" :span="24">
          <el-form-item label="展示排队人数">
            <el-switch v-model="form.queueEtaEnabled" />
          </el-form-item>
        </el-col>
      </el-row>

      <el-form-item label="非工作时间提示">
        <el-input
          v-model="form.humanOfflineMessage"
          type="textarea"
          :rows="2"
          placeholder="可用 {next_open} 占位下次营业时间"
        />
      </el-form-item>

      <el-form-item label="营业中暂无坐席提示">
        <el-input v-model="form.humanBusyMessage" type="textarea" :rows="2" />
      </el-form-item>

      <el-form-item label="人工班次">
        <div class="schedule-editor">
          <div class="schedule-toolbar">
            <el-button size="small" @click="applyWorkdayPreset">工作日 09:00-18:00</el-button>
            <el-button size="small" @click="applyAlwaysOnPreset">每天 00:00-23:59</el-button>
            <el-button size="small" @click="copyMondayToWeekdays">复制周一到工作日</el-button>
          </div>

          <div
            v-for="day in weekSchedule"
            :key="day.key"
            class="schedule-day"
            :class="{ 'is-off': !day.enabled }"
          >
            <div class="schedule-day__head">
              <el-switch
                :model-value="day.enabled"
                :active-text="day.label"
                inactive-text="休息"
                @change="onDaySwitchChangeByKey(day.key, $event)"
              />
              <el-button
                link
                type="primary"
                size="small"
                :disabled="!day.enabled && day.slots.length === 0"
                @click="addSlot(day)"
              >
                添加时段
              </el-button>
            </div>

            <div v-if="day.enabled" class="schedule-day__slots">
              <div
                v-for="(slot, index) in day.slots"
                :key="`${day.key}-${index}`"
                class="schedule-slot"
              >
                <el-time-picker
                  v-model="slot.start"
                  format="HH:mm"
                  value-format="HH:mm"
                  placeholder="开始"
                  :clearable="false"
                  style="width: 120px"
                />
                <span class="schedule-slot__sep">至</span>
                <el-time-picker
                  v-model="slot.end"
                  format="HH:mm"
                  value-format="HH:mm"
                  placeholder="结束"
                  :clearable="false"
                  style="width: 120px"
                />
                <el-button
                  link
                  type="danger"
                  size="small"
                  :disabled="day.slots.length <= 1"
                  @click="removeSlot(day, index)"
                >
                  删除
                </el-button>
              </div>
            </div>
            <p v-else class="schedule-day__off">当天不上班，用户将进入留言</p>
          </div>

          <div class="schedule-holidays">
            <div class="schedule-holidays__head">
              <span>节假日休息（整天关闭）</span>
              <el-date-picker
                v-model="holidayPicker"
                type="date"
                value-format="YYYY-MM-DD"
                placeholder="添加日期"
                style="width: 160px"
                @change="onHolidayPickerChange"
              />
            </div>
            <div v-if="holidayDates.length" class="schedule-holidays__tags">
              <el-tag
                v-for="date in holidayDates"
                :key="date"
                closable
                @close="removeHolidayDate(date)"
              >
                {{ date }}
              </el-tag>
            </div>
            <p v-else class="model-hint ok">未设置节假日；可按天添加整日休息。</p>
          </div>
        </div>
      </el-form-item>
    </el-form>
  </div>
</template>

<style scoped>
.page {
  padding: 20px 24px 40px;
}

.page-header {
  display: flex;
  justify-content: space-between;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 20px;
}

.page-header h1 {
  margin: 0 0 6px;
  font-size: 22px;
}

.page-header p {
  margin: 0;
  color: #64748b;
  max-width: 720px;
  line-height: 1.5;
}

.form {
  max-width: 960px;
  background: #fff;
  border-radius: 12px;
  padding: 20px;
}

.section-title {
  margin: 28px 0 6px;
  font-size: 16px;
  font-weight: 600;
  color: #0f172a;
}

.section-desc {
  margin: 0 0 16px;
  color: #64748b;
  font-size: 13px;
  line-height: 1.5;
}

.mono-input :deep(textarea) {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.45;
}

.schedule-editor {
  width: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.schedule-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.schedule-day {
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  padding: 12px 14px;
  background: #f8fafc;
}

.schedule-day.is-off {
  background: #fff;
}

.schedule-day__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.schedule-day__slots {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 12px;
}

.schedule-slot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.schedule-slot__sep {
  color: #64748b;
  font-size: 13px;
}

.schedule-day__off {
  margin: 10px 0 0;
  color: #94a3b8;
  font-size: 13px;
}

.schedule-holidays {
  border: 1px dashed #cbd5e1;
  border-radius: 10px;
  padding: 12px 14px;
  background: #fff;
}

.schedule-holidays__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  font-size: 13px;
  color: #334155;
  font-weight: 500;
}

.schedule-holidays__tags {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.model-hint {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.5;
}

.model-hint.warn {
  color: #b45309;
}

.model-hint.ok {
  color: #64748b;
}

.icon-editor {
  width: 100%;
}

.icon-editor__row {
  display: flex;
  gap: 8px;
  align-items: center;
}

.icon-editor__preview {
  margin-top: 10px;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  overflow: hidden;
  border: 1px solid #e2e8f0;
  background: #f8fafc;
}

.icon-editor__preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
</style>
