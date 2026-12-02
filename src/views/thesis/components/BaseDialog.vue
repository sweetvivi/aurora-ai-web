<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import {
  acquireLayerEntry,
  isTopLayer,
  lockScroll,
  releaseLayerEntry,
  unlockScroll,
} from '../dialog-layer'

/**
 * 通用弹窗
 *
 * 只负责四件事：遮罩点击关闭、ESC 关闭、打开时锁滚动、**按打开顺序层叠**。
 * 内容全部由插槽提供，避免每加一个弹窗就复制一遍这层逻辑。
 */
const props = withDefaults(
  defineProps<{
    open: boolean
    width?: string
    closable?: boolean
    /**
     * 让内容填满固定高度（阅读器、分栏界面用）。
     * 默认弹窗是「内容多高、弹窗多高 + 整体滚动」，全文阅读器需要的是
     * 「弹窗固定高、只有正文滚动」，否则目录会跟着整页滚走。
     */
    fill?: boolean
  }>(),
  { width: '460px', closable: true, fill: false },
)

const emit = defineEmits<{ close: [] }>()

/**
 * 本弹窗当前使用的层级号。
 *
 * **为什么不能写死 z-index。** 所有论文弹窗都 `<Teleport to="body">` 到同一层，
 * 层级相同时由 DOM 顺序决定谁在上 —— 阅读器在模板里声明得比封面弹窗靠后，
 * 于是「点阅读器里的导出、封面弹窗弹在阅读器后面」，用户只看到阅读器。
 *
 * 改成打开时领号：后打开的一定号码更大、一定在上层。这样无论模板顺序、
 * 无论弹窗之间的父子关系，语义都正确 —— 这也正是用户对弹窗的直觉。
 */
const zIndex = ref<number | null>(null)

/** 本弹窗的层叠身份；ESC 只由它响应，避免叠窗时按一下就全关。 */
const layerId = ref<number | null>(null)

function onKeydown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !props.closable) return
  // 叠窗时只有最上面那个该关；否则一次 ESC 会把底下的阅读器也关掉
  if (!isTopLayer(layerId.value)) return
  emit('close')
}

watch(
  () => props.open,
  (open, wasOpen) => {
    if (open) {
      const entry = acquireLayerEntry()
      zIndex.value = entry.zIndex
      layerId.value = entry.id
      document.addEventListener('keydown', onKeydown)
      lockScroll()
    } else {
      // 只在「从开到关」的转换里归还：初始渲染时 open 为 false，
      // 那时并没有领过号、也没有加锁，误归还会减掉别的弹窗的。
      if (wasOpen && zIndex.value !== null) {
        if (layerId.value !== null) releaseLayerEntry(layerId.value)
        unlockScroll()
        zIndex.value = null
        layerId.value = null
      }
      document.removeEventListener('keydown', onKeydown)
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  // 组件在打开状态下被销毁（路由切换、v-if 提前卸载）也必须归还，
  // 否则计数器只增不减，最终触到上限回绕、滚动锁也永远解不开。
  if (zIndex.value !== null) {
    if (layerId.value !== null) releaseLayerEntry(layerId.value)
    unlockScroll()
    zIndex.value = null
    layerId.value = null
  }
  document.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <Teleport to="body">
    <Transition
      enter-active-class="thesis-dialog-enter"
      enter-from-class="thesis-dialog-enter-from"
      leave-active-class="thesis-dialog-leave"
      leave-to-class="thesis-dialog-leave-to"
    >
      <div v-if="open" class="thesis-dialog-root" :style="{ zIndex: zIndex ?? undefined }">
        <div class="thesis-dialog-mask" @click="closable && emit('close')" />
        <div
          class="thesis-dialog"
          :class="{ 'thesis-dialog--fill': fill }"
          :style="{ maxWidth: width }"
          role="dialog"
          aria-modal="true"
        >
          <slot />
          <button
            v-if="closable"
            class="thesis-dialog__x"
            type="button"
            aria-label="关闭"
            @click="emit('close')"
          >
            <X :size="16" />
          </button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<style scoped>
.thesis-dialog-root {
  position: fixed;
  inset: 0;
  /*
   * 这里**不写 z-index** —— 层级由脚本按打开顺序动态给出（见 dialog-layer.ts）。
   *
   * 写死数字解决不了问题：站内浮层从 50 到 3000 都有，而论文页的阅读器和封面弹窗
   * 会同时存在。两者同为 1900 时，谁在上只取决于模板里的声明顺序，
   * 于是「阅读器里点导出，封面弹窗被阅读器盖住」。
   * 兜底值放在下面的 `--thesis-dialog-z` 上，正常路径永远走内联 style。
   */
  z-index: var(--thesis-dialog-z, 1900);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.thesis-dialog-mask {
  position: absolute;
  inset: 0;
  background: rgba(15, 23, 42, 0.45);
  backdrop-filter: blur(2px);
}

.thesis-dialog {
  position: relative;
  width: 100%;
  max-height: 90vh;
  overflow-y: auto;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.28);
}

.thesis-dialog--fill {
  display: flex;
  height: 88vh;
  flex-direction: column;
  overflow: hidden;
}

.thesis-dialog--fill > :deep(*) {
  min-height: 0;
  flex: 1;
}

.thesis-dialog__x {
  position: absolute;
  top: 12px;
  right: 14px;
  display: flex;
  width: 26px;
  height: 26px;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.thesis-dialog__x:hover {
  background: #f1f5f9;
  color: #475569;
}

.thesis-dialog-enter-active,
.thesis-dialog-leave-active {
  transition: opacity 0.16s ease;
}

.thesis-dialog-enter-from,
.thesis-dialog-leave-to {
  opacity: 0;
}
</style>
