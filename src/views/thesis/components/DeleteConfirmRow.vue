<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Trash2 } from 'lucide-vue-next'

/**
 * 大纲行的删除二次确认条
 *
 * 不用 ElMessageBox：删除在大纲里是「调结构」里最轻的一步，一次误点就弹一个
 * 模态框会打断连续整理的节奏，而模态框的确认键默认聚焦，手快的人回车一样会误删。
 *
 * 这里就地替换整行，把「删的是哪一条、会连带删掉几层」直接写在动作旁边；
 * 初始终点放在**取消**上，回车 / 空格都不会造成破坏。
 */
const props = defineProps<{
  /** 被删除节点的显示标题（二级 / 三级已带编号前缀） */
  label: string
  /** 会一并删除的子标题数量，不含自己 */
  descendants: number
}>()

const emit = defineEmits<{ cancel: []; confirm: [] }>()

const text = computed(() =>
  props.descendants > 0
    ? `删除「${props.label}」及其中 ${props.descendants} 个子标题？`
    : `删除「${props.label}」？`,
)

const cancelEl = ref<HTMLButtonElement | null>(null)

// 默认焦点给「取消」：误点垃圾桶之后，随手一个回车也不该把章节删掉
onMounted(() => cancelEl.value?.focus())
</script>

<template>
  <div class="thesis-confirm" role="alertdialog" aria-label="确认删除">
    <Trash2 :size="13" class="thesis-confirm__icon" />
    <span class="thesis-confirm__text">{{ text }}</span>
    <button ref="cancelEl" class="thesis-confirm__btn" type="button" @click="emit('cancel')">
      取消
    </button>
    <button class="thesis-confirm__btn thesis-confirm__btn--danger" type="button" @click="emit('confirm')">
      删除
    </button>
  </div>
</template>

<style scoped>
.thesis-confirm {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 8px;
  border: 1px solid #fecdd3;
  border-radius: 7px;
  background: #fff1f2;
  padding: 4px 8px;
}

.thesis-confirm__icon {
  flex: 0 0 auto;
  color: #e11d48;
}

.thesis-confirm__text {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  font-weight: 600;
  color: #9f1239;
}

.thesis-confirm__btn {
  flex: 0 0 auto;
  border: 1px solid #e8ecf2;
  border-radius: 6px;
  background: #fff;
  padding: 3px 9px;
  font-family: inherit;
  font-size: 11.5px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}

.thesis-confirm__btn:hover {
  background: #f8fafc;
  border-color: #cbd5e1;
}

.thesis-confirm__btn:focus-visible {
  outline: 2px solid #60a5fa;
  outline-offset: 1px;
}

.thesis-confirm__btn--danger {
  border-color: #e11d48;
  background: #e11d48;
  color: #fff;
}

.thesis-confirm__btn--danger:hover {
  border-color: #be123c;
  background: #be123c;
}
</style>