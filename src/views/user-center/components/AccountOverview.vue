<script setup lang="ts">
/**
 * 账号概览（静态稿右下方 2 列信息网格）
 *
 * 字段与后端接口的对应关系：
 * | 展示项     | 来源                                                         |
 * | ---------- | ------------------------------------------------------------ |
 * | 用户ID     | `GET /api/v1/auth/me` → `id`                                  |
 * | 会员到期   | `GET /api/v1/auth/me` → `vipExpiresAt`（null 即未开通）        |
 * | 会员开通   | 同上，按 `vipExpiresAt` 推导                                  |
 * | 最后登录   | 后端暂无接口 → 留空                                           |
 * | 我的邀请码 | 后端暂无接口 → 留空                                           |
 * | 账号绑定   | `phone` / `email` 是否为空；微信绑定暂无接口 → 显示未绑        |
 */
import type { AccountBinding } from '../data'

defineProps<{
  userId: string
  /** 会员到期时间文案，未开通时为空 */
  vipExpires: string
  /** 会员开通状态文案 */
  memberOpened: string
  /** 最后登录时间（后端暂无接口） */
  lastLogin: string
  /** 我的邀请码（后端暂无接口） */
  inviteCode: string
  bindings: AccountBinding[]
  /** 是否会员，用于「未开通」置灰 */
  isVip: boolean
}>()

/** 绑定状态文案：`手机未绑` / `邮箱已绑` */
function bindingText(binding: AccountBinding) {
  return `${binding.name}${binding.bound === true ? '已绑' : '未绑'}`
}
</script>

<template>
  <div class="overview-section">
    <div class="section-title">账号概览</div>
    <div class="info-grid">
      <!-- 用户ID -->
      <div class="info-item">
        <div class="info-left">
          <div class="info-icon bg-blue">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
            >
              <line x1="4" y1="9" x2="20" y2="9"></line>
              <line x1="4" y1="15" x2="20" y2="15"></line>
              <line x1="10" y1="3" x2="8" y2="21"></line>
              <line x1="16" y1="3" x2="14" y2="21"></line>
            </svg>
          </div>
          <span class="info-label">用户ID</span>
        </div>
        <span class="info-value">{{ userId }}</span>
      </div>

      <!-- 会员到期 -->
      <div class="info-item">
        <div class="info-left">
          <div class="info-icon bg-yellow">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor">
              <path
                d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"
              />
            </svg>
          </div>
          <span class="info-label">会员到期</span>
        </div>
        <span class="info-value" :class="{ 'text-muted': !isVip }">{{ vipExpires }}</span>
      </div>

      <!-- 会员开通 -->
      <div class="info-item">
        <div class="info-left">
          <div class="info-icon bg-green">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
            >
              <polyline points="20 6 9 17 4 12"></polyline>
            </svg>
          </div>
          <span class="info-label">会员开通</span>
        </div>
        <span class="info-value" :class="{ 'text-muted': !isVip }">{{ memberOpened }}</span>
      </div>

      <!-- 最后登录 -->
      <div class="info-item">
        <div class="info-left">
          <div class="info-icon bg-purple">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2.5"
            >
              <circle cx="12" cy="12" r="10"></circle>
              <polyline points="12 6 12 12 16 14"></polyline>
            </svg>
          </div>
          <span class="info-label">最后登录</span>
        </div>
        <span class="info-value">{{ lastLogin }}</span>
      </div>

      <!-- 我的邀请码 -->
      <div class="info-item">
        <div class="info-left">
          <div class="info-icon bg-orange">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <polyline points="20 12 20 22 4 22 4 12"></polyline>
              <rect x="2" y="7" width="20" height="5"></rect>
              <line x1="12" y1="22" x2="12" y2="7"></line>
              <path d="M12 7H7.5a2.5 2.5 0 0 1 0-5C11 2 12 7 12 7z"></path>
              <path d="M12 7h4.5a2.5 2.5 0 0 0 0-5C13 2 12 7 12 7z"></path>
            </svg>
          </div>
          <span class="info-label">我的邀请码</span>
        </div>
        <span class="info-value">{{ inviteCode }}</span>
      </div>

      <!-- 账号绑定 -->
      <div class="info-item">
        <div class="info-left">
          <div class="info-icon bg-pink">
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
            >
              <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
              <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
            </svg>
          </div>
          <span class="info-label">账号绑定</span>
        </div>
        <div class="binding-tags">
          <span v-for="binding in bindings" :key="binding.name" class="binding-tag">
            {{ bindingText(binding) }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overview-section {
  background: #ffffff;
  border: 1px solid #f1f5f9;
  border-radius: 12px;
  padding: 24px;
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02);
}

.section-title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  color: #1e293b;
  margin-bottom: 20px;
}

.section-title::before {
  content: '';
  width: 3.5px;
  height: 15px;
  background: #2563eb;
  border-radius: 2px;
}

.info-grid {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 16px;
}

.info-item {
  background: #f8fafc;
  border-radius: 8px;
  padding: 14px 18px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  border: 1px solid #f1f5f9;
}

.info-left {
  display: flex;
  align-items: center;
  gap: 12px;
}

.info-icon {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.info-icon.bg-blue {
  background: #eff6ff;
  color: #3b82f6;
}
.info-icon.bg-yellow {
  background: #fefce8;
  color: #eab308;
}
.info-icon.bg-green {
  background: #f0fdf4;
  color: #22c55e;
}
.info-icon.bg-purple {
  background: #faf5ff;
  color: #a855f7;
}
.info-icon.bg-orange {
  background: #fff7ed;
  color: #f97316;
}
.info-icon.bg-pink {
  background: #fdf2f8;
  color: #ec4899;
}

.info-label {
  font-size: 13px;
  color: #475569;
  font-weight: 500;
}

.info-value {
  font-size: 13px;
  font-weight: 500;
  color: #1e293b;
}

.info-value.text-muted {
  color: #94a3b8;
  font-weight: normal;
}

.binding-tags {
  display: flex;
  gap: 6px;
}

.binding-tag {
  background: #f1f5f9;
  color: #94a3b8;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 4px;
}
</style>
