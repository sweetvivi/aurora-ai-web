<script setup lang="ts">
/**
 * 用户信息头部卡片（静态稿「等级 / 积分」那一块）
 *
 * 数据来源：`GET /api/v1/auth/me`
 * - 头像：`avatarUrl`（平台附件需鉴权拉取后展示）
 * - 名称：昵称优先，昵称为空回退登录名（头像右侧展示，取不到显示「未登录」）
 * - 等级：有 `vipExpiresAt` 视为会员，否则普通会员；**会员体系未上线，默认不展示**（`showLevel`）
 * - 积分：后端暂无接口，`points` 传 null 时留空
 */
import { computed, watch } from 'vue'
import { DEFAULT_AVATAR_URL } from '@/assets/defaultAvatar'
import { useProtectedMedia } from '@/composables/useProtectedMedia'
import { SHOW_POINTS } from '@/utils/billing'
import { EMPTY_VALUE } from '../data'

const props = defineProps<{
  avatarUrl?: string | null
  /** 展示名（昵称优先，回退登录名） */
  displayName?: string
  /** 登录名，作为展示名下方的小字 */
  username?: string
  /** 等级文案，如「普通会员」 */
  memberLabel: string
  /** 是否展示「等级」标签：会员体系未上线，默认关闭 */
  showLevel?: boolean
  /** 积分；后端暂无接口，null 表示留空 */
  points?: number | null
  /** 头像上传中 */
  uploading?: boolean
}>()

defineEmits<{
  changeAvatar: []
}>()

const media = useProtectedMedia()

watch(
  () => props.avatarUrl,
  (url) => {
    if (url) void media.load(url)
  },
  { immediate: true },
)

const displayAvatarUrl = computed(() => {
  if (!props.avatarUrl) return DEFAULT_AVATAR_URL
  return media.displayUrl(props.avatarUrl) || DEFAULT_AVATAR_URL
})

const avatarStyle = computed(() => ({
  backgroundImage: `url("${displayAvatarUrl.value.replaceAll('"', '%22')}")`,
}))

const pointsText = computed(() =>
  typeof props.points === 'number' ? String(props.points) : EMPTY_VALUE,
)

/** 昵称优先，回退登录名 */
const displayName = computed(() => (props.displayName || props.username || '').trim() || '未登录')

/** 登录名小字：与展示名（忽略大小写）相同时不重复渲染 */
const subName = computed(() => {
  const username = (props.username || '').trim()
  if (!username) return ''
  return username.toLowerCase() === displayName.value.toLowerCase() ? '' : username
})

/** 等级标签是否渲染：显式开启（showLevel=true）且有文案才显示 */
const levelVisible = computed(() => props.showLevel === true && !!props.memberLabel)
</script>

<template>
  <div class="user-profile-card">
    <div class="avatar-wrapper">
      <div class="avatar-lg has-image" :style="avatarStyle" aria-hidden="true"></div>
      <button
        class="avatar-camera-btn"
        type="button"
        title="更换头像"
        :disabled="uploading"
        :aria-busy="uploading"
        @click="$emit('changeAvatar')"
      >
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
        >
          <path
            d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"
          ></path>
          <circle cx="12" cy="13" r="4"></circle>
        </svg>
      </button>
    </div>

    <div class="user-info">
      <!-- 头像右侧的用户名：昵称优先，昵称为空回退登录名 -->
      <div class="user-name" :title="displayName">{{ displayName }}</div>
      <div v-if="subName" class="user-sub" :title="subName">{{ subName }}</div>

      <div v-if="levelVisible || SHOW_POINTS" class="user-tags">
        <div v-if="levelVisible" class="tag-vip">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z" />
          </svg>
          等级：{{ memberLabel }}
        </div>
        <div v-if="SHOW_POINTS" class="tag-points">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M19 5h-2V3H7v2H5c-1.1 0-2 .9-2 2v1c0 2.55 1.92 4.63 4.39 4.94A5.01 5.01 0 0 0 11 15.9V19H7v2h10v-2h-4v-3.1c1.8-.3 3.3-1.6 3.61-3.36C19.08 12.63 21 10.55 21 8V7c0-1.1-.9-2-2-2zM5 8V7h2v3.82C5.84 10.4 5 9.3 5 8zm14 0c0 1.3-.84 2.4-2 2.82V7h2v1z"
            />
          </svg>
          积分：{{ pointsText }}
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.user-profile-card {
  background: #ffffff;
  border: 1px solid #f1f5f9;
  border-radius: 12px;
  padding: 24px;
  display: flex;
  align-items: center;
  gap: 20px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
}

.avatar-wrapper {
  position: relative;
  width: 68px;
  height: 68px;
}

.avatar-lg {
  width: 100%;
  height: 100%;
  border-radius: 50%;
  background-color: #f1f5f9;
  background-size: cover;
  background-position: center;
  border: 2px solid #e2e8f0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #64748b;
  font-size: 30px;
}

.avatar-camera-btn {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 22px;
  height: 22px;
  padding: 0;
  background: #3b82f6;
  border: 2px solid #ffffff;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: #ffffff;
  cursor: pointer;
}

.avatar-camera-btn:disabled {
  opacity: 0.65;
  cursor: wait;
}

.user-info {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.user-name {
  color: #0f172a;
  font-size: 16px;
  font-weight: 700;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-sub {
  margin-top: -4px;
  color: #94a3b8;
  font-size: 12px;
  line-height: 1.3;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-tags {
  display: flex;
  gap: 12px;
}

.tag-vip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #fffbeb;
  border: 1px solid #fef3c7;
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 12px;
  color: #d97706;
  font-weight: 500;
}

.tag-points {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: #fff7ed;
  border: 1px solid #ffedd5;
  padding: 4px 12px;
  border-radius: 6px;
  font-size: 12px;
  color: #ea580c;
  font-weight: 500;
}
</style>
