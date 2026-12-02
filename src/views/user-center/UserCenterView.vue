<script setup lang="ts">
/**
 * 个人中心
 * ========
 *
 * 由静态稿《个人中心 - 账号概览》组件化而来，页面结构保持原样：
 *
 * ```
 * ToolsShell（通用侧边栏，跳转时保持不变）
 * └── UserCenterView
 *     ├── AppTopBar         全站统一顶栏（搜索框 + 通知 / 帮助 / 设置 / 账号）
 *     └── .page-layout      左侧「个人中心」二级导航常驻 + 右侧内容随子路由切换
 * ```
 *
 * 点击顶栏账号头像即进入本页（见 AppTopBar 的 `accountTo`）。
 */
import { computed, ref } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import AppTopBar from '@/components/layout/AppTopBar.vue'
import UserCenterNav from './components/UserCenterNav.vue'
import { userCenterNavItems } from './data'

const route = useRoute()

/** 顶栏搜索框关键词（搜索本身由顶栏内建的全局工具检索负责） */
const headerQuery = ref('')

/** 当前二级导航：按子路由地址反推，子路由共用同一个壳 */
const activeKey = computed(
  () => userCenterNavItems.find((item) => item.to === route.path)?.key ?? 'profile',
)
</script>

<template>
  <div class="uc-page">
    <!-- 顶栏：全站统一实现，搜索框由组件内建 -->
    <AppTopBar v-model:search="headerQuery" />

    <!-- 页面主体布局：左侧二级导航常驻，右侧内容区随子路由替换 -->
    <div class="page-layout">
      <UserCenterNav :items="userCenterNavItems" :active-key="activeKey" />
      <RouterView />
    </div>
  </div>
</template>

<style scoped>
.uc-page {
  min-height: 100%;
  display: flex;
  flex-direction: column;
  background-color: #ffffff;
  color: #334155;
}

/* ── 页面主体架构（静态稿 .page-layout） ── */
.page-layout {
  flex: 1;
  display: flex;
  padding: 24px 32px;
  gap: 32px;
  max-width: 1720px;
  margin: 0 auto;
  width: 100%;
}

@media (max-width: 900px) {
  .page-layout {
    flex-direction: column;
    gap: 18px;
    padding: 20px 16px 28px;
  }
}

@media (max-width: 480px) {
  .page-layout {
    padding: 18px 14px 24px;
  }
}
</style>
