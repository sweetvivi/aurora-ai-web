<script setup lang="ts">
/**
 * 个人中心里尚未接入内容的模块（协议中心 / 其他设置）
 *
 * 静态稿只给了「个人信息」一页的内容，这两页保留与其它子页一致的
 * 标题层级 + 一张空态卡片；接口就绪后把对应的 section 组件替换进来即可。
 */
import { computed } from 'vue'

const props = defineProps<{
  /** 模块名，与左侧二级导航一致 */
  title: string
  /** 标题下的一句说明；不传用通用文案 */
  description?: string
}>()

const descriptionText = computed(
  () => props.description || '该功能即将开放，敬请期待',
)
</script>

<template>
  <main class="main-content">
    <!-- 与余额 / 我的账号 / 账号安全 / 个人信息同一标题规范，切换时内容起点不跳动 -->
    <div class="page-heading">
      <div>
        <h1>{{ title }}</h1>
        <p>{{ descriptionText }}</p>
      </div>
    </div>

    <section class="overview-section">
      <p class="empty-text">暂无内容</p>
    </section>
  </main>
</template>

<style scoped>
.main-content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.page-heading h1 {
  margin: 0;
  color: #0f172a;
  font-size: 22px;
  font-weight: 700;
  line-height: 1.25;
}

.page-heading p {
  margin: 7px 0 0;
  color: #94a3b8;
  font-size: 12px;
}

.overview-section {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 180px;
  padding: 22px;
  border: 1px dashed #e2e8f0;
  border-radius: 10px;
  background: #ffffff;
}

.empty-text {
  margin: 0;
  color: #94a3b8;
  font-size: 13px;
}
</style>
