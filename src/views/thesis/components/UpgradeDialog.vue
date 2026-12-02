<script setup lang="ts">
import { computed } from 'vue'
import { CheckCircle2, Crown } from 'lucide-vue-next'

/**
 * 付费引导
 *
 * 体验流程：价格按字数档位展示，点按钮不调支付网关、不产生扣费。
 * 但按钮之后是**真实**的全文生成（逐章调模型、按 token 计费），所以文案必须与实现一致——
 * 这里不写「知网文献」，因为实现用的是公开学术索引，写错就是把用户当外行骗。
 */
const props = defineProps<{
  tierLabel: string
  targetWords: number
}>()

const emit = defineEmits<{ close: []; pay: [] }>()

const price = computed(() => {
  const table: Record<number, number> = {
    2000: 29,
    3000: 39,
    5000: 39,
    8000: 49,
    10000: 59,
    15000: 79,
    20000: 99,
    25000: 129,
  }
  return table[props.targetWords] ?? 49
})

const perks = [
  { title: '完整论文全文（按目标字数逐章生成）', desc: '严格按左侧题目、学历、专业与大纲结构撰写' },
  { title: '真实可核验的参考文献', desc: '取自公开学术索引，每条附 DOI，可点开核对原文' },
  { title: '参考文献与致谢单独成节', desc: '参考文献由核验清单直接生成，不由模型编造' },
  { title: '导出 Word', desc: '宋体 / 黑体与首行缩进已排好，可直接交稿' },
]
</script>

<template>
  <div class="thesis-upgrade">
    <div class="thesis-upgrade__head">
      <h3 class="thesis-upgrade__title">
        <Crown :size="15" color="#f59e0b" />
        解锁全文生成
      </h3>
    </div>

    <p class="thesis-upgrade__sub">
      免费版可无限生成与编辑大纲；全文生成按篇计费，一次购买永久可下载。
    </p>

    <div class="thesis-upgrade__perks">
      <div v-for="perk in perks" :key="perk.title" class="thesis-upgrade__perk">
        <CheckCircle2 :size="15" color="#10b981" />
        <div>
          <p class="thesis-upgrade__perk-title">{{ perk.title }}</p>
          <p class="thesis-upgrade__perk-desc">{{ perk.desc }}</p>
        </div>
      </div>
    </div>

    <div class="thesis-upgrade__price">
      <div>
        <p class="thesis-upgrade__price-label">{{ tierLabel }} · {{ (targetWords / 1000).toFixed(0) }}K 字档位</p>
        <p class="thesis-upgrade__price-value">
          ¥{{ price }}
          <span class="thesis-upgrade__price-unit">/ 篇（体验价）</span>
        </p>
      </div>
      <span class="thesis-upgrade__discount">体验</span>
    </div>

    <button class="thesis-upgrade__pay" type="button" @click="emit('pay')">开始生成全文</button>
    <p class="thesis-upgrade__note">
      当前为体验流程，点击不产生扣费；全文会真实调用模型，按章节逐段生成
    </p>
    <button class="thesis-upgrade__cancel" type="button" @click="emit('close')">先继续完善大纲</button>
  </div>
</template>

<style scoped>
.thesis-upgrade {
  padding: 22px 24px 24px;
}

.thesis-upgrade__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.thesis-upgrade__title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-upgrade__sub {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: #64748b;
}

.thesis-upgrade__perks {
  margin-top: 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.thesis-upgrade__perk {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  border-radius: 8px;
  background: #f8fafc;
  padding: 8px 12px;
}

.thesis-upgrade__perk-title {
  font-size: 12.5px;
  font-weight: 600;
  color: #1e293b;
}

.thesis-upgrade__perk-desc {
  margin-top: 1px;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-upgrade__price {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  margin-top: 16px;
  border: 1px solid #bfdbfe;
  border-radius: 12px;
  background: rgba(239, 246, 255, 0.6);
  padding: 12px 16px;
}

.thesis-upgrade__price-label {
  font-size: 11px;
  color: #64748b;
}

.thesis-upgrade__price-value {
  margin-top: 2px;
  font-size: 21px;
  font-weight: 800;
  color: #1d4ed8;
}

.thesis-upgrade__price-unit {
  margin-left: 4px;
  font-size: 11px;
  font-weight: 500;
  color: #94a3b8;
}

.thesis-upgrade__discount {
  border-radius: 4px;
  background: #f43f5e;
  padding: 2px 6px;
  font-size: 10px;
  font-weight: 700;
  color: #fff;
}

.thesis-upgrade__pay {
  width: 100%;
  margin-top: 16px;
  border: 0;
  border-radius: 12px;
  background: var(--th-primary, #1677ff);
  padding: 12px;
  font-family: inherit;
  font-size: 13.5px;
  font-weight: 700;
  color: #fff;
  box-shadow: 0 6px 16px rgba(22, 119, 255, 0.25);
  cursor: pointer;
  transition: background 0.15s;
}

.thesis-upgrade__pay:hover {
  background: var(--app-color-primary-hover, #4096ff);
}

.thesis-upgrade__note {
  margin-top: 8px;
  text-align: center;
  font-size: 10.5px;
  color: #94a3b8;
}

.thesis-upgrade__cancel {
  width: 100%;
  margin-top: 6px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  padding: 8px;
  font-family: inherit;
  font-size: 12px;
  font-weight: 600;
  color: #94a3b8;
  cursor: pointer;
  transition: background 0.15s, color 0.15s;
}

.thesis-upgrade__cancel:hover {
  background: #f8fafc;
  color: #64748b;
}
</style>
