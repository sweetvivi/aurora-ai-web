<script setup lang="ts">
import { computed } from 'vue'
import { CheckCircle2, Sparkles, Wallet } from 'lucide-vue-next'
import { useBalanceCurrency } from '@/composables/useBalanceCurrency'
import type { MoneyAmount } from '@/utils/money'

/**
 * 生成全文前的确认框（计费说明）
 *
 * 计费口径与大纲、对话一致：**按 token 计费**，从当前账号余额扣减，
 * 没有「按篇购买 / 解锁一次永久可下载」这一层本地定价 —— 那只是演示期的占位，
 * 与真实扣费口径不符，会把用户对价格的预期带偏。
 *
 * 因此这里只做三件事：说明钱怎么算、把当前余额摆出来、余额为零时把按钮换成「去充值」。
 */
const props = defineProps<{
  tierLabel: string
  targetWords: number
  /** 本次预计要写的章数（不含参考文献与致谢，它们由服务端组装） */
  chapters: number
  modelLabel: string
  /** 当前账号的可用余额（美元 / 人民币双口径）；null 表示查不到 */
  balance: MoneyAmount | null
  balanceLoading: boolean
  /** 中继令牌为不限额时，余额 0 不代表不能生成 */
  unlimitedQuota: boolean
  referenceEnabled: boolean
}>()

const emit = defineEmits<{ close: []; generate: []; recharge: [] }>()

const { format: formatMoney, label: balanceCurrencyLabel } = useBalanceCurrency()

/**
 * 余额是否为零按**美元账本**判断，不按当前显示币种。
 *
 * 人民币是折算值，两位小数上会有分位误差；用显示值判断可能出现「后台已归零、
 * 这里还显示 ¥0.01」从而放行一次注定失败的生成。
 */
const insufficient = computed(
  () => !props.unlimitedQuota && props.balance !== null && !(props.balance.usd > 0),
)

const balanceText = computed(() => {
  if (props.balanceLoading) return '余额查询中…'
  if (props.unlimitedQuota) return '不限额'
  if (props.balance === null) return '余额 --'
  return formatMoney(props.balance)
})

const perks = computed(() => [
  {
    title: `逐章撰写 · 预计 ${props.chapters} 章`,
    desc: '每章重新带上题目、学历、专业与完整大纲，不跑题',
  },
  {
    title: props.referenceEnabled ? '真实可核验的参考文献' : '参考文献已关闭',
    desc: props.referenceEnabled
      ? '取自公开学术索引，每条附 DOI，可点开核对原文'
      : '本次请求未启用文献引用，正文不会出现编造的文献',
  },
  { title: '参考文献与致谢单独成节', desc: '由核验清单直接组装，不由模型编造' },
  { title: '导出 Word', desc: '标准 .docx，A4 版面 + 自动目录 + 页码，可直接交稿' },
])
</script>

<template>
  <div class="thesis-billing">
    <div class="thesis-billing__head">
      <h3 class="thesis-billing__title">
        <Sparkles :size="15" color="#1677ff" />
        生成全文
      </h3>
      <span class="thesis-billing__tag">按 token 计费</span>
    </div>

    <p class="thesis-billing__sub">
      全文与大纲、对话共用同一份 <b>账户余额</b>：每章一次模型调用，结束后按实际 token 扣减，
      不另收「按篇」费用，也没有需要单独解锁的档位。
    </p>

    <div class="thesis-billing__perks">
      <div v-for="perk in perks" :key="perk.title" class="thesis-billing__perk">
        <CheckCircle2 :size="15" color="#10b981" />
        <div>
          <p class="thesis-billing__perk-title">{{ perk.title }}</p>
          <p class="thesis-billing__perk-desc">{{ perk.desc }}</p>
        </div>
      </div>
    </div>

    <div class="thesis-billing__account" :class="{ 'is-short': insufficient }">
      <div class="thesis-billing__account-row">
        <span class="thesis-billing__account-label">
          <Wallet :size="13" color="#64748b" />
          当前账号余额
          <span class="thesis-billing__account-currency">（{{ balanceCurrencyLabel }}）</span>
        </span>
        <span class="thesis-billing__account-value">{{ balanceText }}</span>
      </div>
      <p class="thesis-billing__account-meta">
        {{ tierLabel }} · {{ (targetWords / 1000).toFixed(0) }}K 字 · {{ modelLabel }}
      </p>
      <p v-if="insufficient" class="thesis-billing__account-warn">
        余额不足以开始生成：充值后回到本页即可继续，已保存的大纲不会丢。
      </p>
      <p v-else class="thesis-billing__account-note">
        开始前会实时校验余额，不足会被直接拦下，不会写到一半才中断。
      </p>
    </div>

    <button
      v-if="insufficient"
      class="thesis-billing__primary is-recharge"
      type="button"
      @click="emit('recharge')"
    >
      余额不足，去充值
    </button>
    <button v-else class="thesis-billing__primary" type="button" @click="emit('generate')">
      开始生成全文
    </button>

    <p class="thesis-billing__note">中止生成只结算已经产生的 token；最终金额以消费记录为准</p>
    <button class="thesis-billing__cancel" type="button" @click="emit('close')">
      先继续完善大纲
    </button>
  </div>
</template>

<style scoped>
.thesis-billing {
  padding: 22px 24px 24px;
}

.thesis-billing__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.thesis-billing__title {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 15px;
  font-weight: 700;
  color: #0f172a;
}

.thesis-billing__tag {
  border-radius: 999px;
  background: #eff6ff;
  padding: 2px 8px;
  font-size: 10.5px;
  font-weight: 600;
  color: #1d4ed8;
}

.thesis-billing__sub {
  margin-top: 8px;
  font-size: 12px;
  line-height: 1.7;
  color: #64748b;
}

.thesis-billing__sub b {
  font-weight: 600;
  color: #334155;
}

.thesis-billing__perks {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.thesis-billing__perk {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  border-radius: 8px;
  background: #f8fafc;
  padding: 8px 12px;
}

.thesis-billing__perk-title {
  font-size: 12.5px;
  font-weight: 600;
  color: #1e293b;
}

.thesis-billing__perk-desc {
  margin-top: 1px;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-billing__account {
  margin-top: 14px;
  border: 1px solid #bfdbfe;
  border-radius: 12px;
  background: rgba(239, 246, 255, 0.6);
  padding: 12px 14px;
}

.thesis-billing__account.is-short {
  border-color: #fecdd3;
  background: rgba(255, 241, 242, 0.7);
}

.thesis-billing__account-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.thesis-billing__account-label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: #64748b;
}

/* 币种只做低对比注记，避免和余额数字抢注意力 */
.thesis-billing__account-currency {
  color: #94a3b8;
  font-size: 11px;
}

.thesis-billing__account-value {
  font-size: 20px;
  font-weight: 800;
  color: #1d4ed8;
  font-variant-numeric: tabular-nums;
}

.thesis-billing__account.is-short .thesis-billing__account-value {
  color: #e11d48;
}

.thesis-billing__account-meta {
  margin-top: 2px;
  font-size: 11px;
  color: #94a3b8;
}

.thesis-billing__account-note,
.thesis-billing__account-warn {
  margin-top: 6px;
  font-size: 11px;
  line-height: 1.6;
}

.thesis-billing__account-note {
  color: #64748b;
}

.thesis-billing__account-warn {
  color: #be123c;
}

.thesis-billing__primary {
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

.thesis-billing__primary:hover {
  background: var(--app-color-primary-hover, #4096ff);
}

.thesis-billing__primary.is-recharge {
  background: #e11d48;
  box-shadow: 0 6px 16px rgba(225, 29, 72, 0.22);
}

.thesis-billing__primary.is-recharge:hover {
  background: #be123c;
}

.thesis-billing__note {
  margin-top: 8px;
  text-align: center;
  font-size: 10.5px;
  color: #94a3b8;
}

.thesis-billing__cancel {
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
  transition:
    background 0.15s,
    color 0.15s;
}

.thesis-billing__cancel:hover {
  background: #f8fafc;
  color: #64748b;
}
</style>
