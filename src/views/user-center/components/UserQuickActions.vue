<script setup lang="ts">
/**
 * 功能快捷卡片（会员特权 / 开发票，可选「数据看板」）
 *
 * 静态稿三张卡片只做展示与跳转入口，后端暂无对应接口，
 * 点击后由父组件统一提示「即将开放」。
 *
 * 「数据看板」由 `showDashboard` 控制，默认隐藏（产品侧暂不上线该入口），
 * 隐藏后网格自动降为两列，保持卡片均分不留空位。
 */
import type { QuickActionKey } from '../data'

withDefaults(defineProps<{ showDashboard?: boolean }>(), { showDashboard: false })

defineEmits<{
  open: [key: QuickActionKey]
}>()
</script>

<template>
  <div class="feature-cards-grid" :class="{ 'is-two-columns': !showDashboard }">
    <!-- 数据看板 -->
    <div v-if="showDashboard" class="feature-card card-blue" @click="$emit('open', 'dashboard')">
      <div class="feature-card-header">
        <div class="feature-card-icon">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <line x1="18" y1="20" x2="18" y2="10"></line>
            <line x1="12" y1="20" x2="12" y2="4"></line>
            <line x1="6" y1="20" x2="6" y2="14"></line>
          </svg>
        </div>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <polyline points="9 18 15 12 9 6"></polyline>
        </svg>
      </div>
      <div>
        <div class="feature-card-title">数据看板</div>
        <div class="feature-card-desc">查看学习数据与统计分析</div>
      </div>
    </div>

    <!-- 会员特权 -->
    <div class="feature-card card-purple" @click="$emit('open', 'upgrade')">
      <div class="feature-card-header">
        <div class="feature-card-icon">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
            <path
              d="M5 16L3 5l5.5 5L12 4l3.5 6L21 5l-2 11H5zm14 3c0 .6-.4 1-1 1H6c-.6 0-1-.4-1-1v-1h14v1z"
            />
          </svg>
        </div>
        <button class="btn-upgrade-pill" type="button" @click.stop="$emit('open', 'upgrade')">
          立即升级
        </button>
      </div>
      <div>
        <div class="feature-card-title">会员特权</div>
        <div class="feature-card-desc">升级会员享受更多专属功能</div>
      </div>
    </div>

    <!-- 开发票 -->
    <div class="feature-card card-green" @click="$emit('open', 'invoice')">
      <div class="feature-card-header">
        <div class="feature-card-icon">
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
          >
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
            <polyline points="14 2 14 8 20 8"></polyline>
            <line x1="12" y1="18" x2="12" y2="12"></line>
            <line x1="9" y1="15" x2="15" y2="15"></line>
          </svg>
        </div>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
        >
          <polyline points="9 18 15 12 9 6"></polyline>
        </svg>
      </div>
      <div>
        <div class="feature-card-title">开发票</div>
        <div class="feature-card-desc">申请开具消费发票和证明</div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.feature-cards-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
}

/* 数据看板隐藏时按实际卡片数均分 */
.feature-cards-grid.is-two-columns {
  grid-template-columns: repeat(2, 1fr);
}

.feature-card {
  height: 100px;
  border-radius: 10px;
  padding: 16px 20px;
  color: #ffffff;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  position: relative;
  cursor: pointer;
  overflow: hidden;
  transition: transform 0.15s, box-shadow 0.15s;
}

.feature-card:hover {
  transform: translateY(-2px);
  box-shadow: 0 8px 16px rgba(0, 0, 0, 0.08);
}

.card-blue {
  background: linear-gradient(135deg, #2563eb 0%, #1d4ed8 100%);
}

.card-purple {
  background: linear-gradient(135deg, #a855f7 0%, #9333ea 100%);
}

.card-green {
  background: linear-gradient(135deg, #22c55e 0%, #16a34a 100%);
}

.feature-card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.feature-card-icon {
  width: 28px;
  height: 28px;
  background: rgba(255, 255, 255, 0.2);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.btn-upgrade-pill {
  background: #ffffff;
  color: #9333ea;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 10px;
  border-radius: 999px;
  border: none;
}

.feature-card-title {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 2px;
}

.feature-card-desc {
  font-size: 11px;
  opacity: 0.85;
  font-weight: 400;
}
</style>
