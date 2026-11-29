<template>
  <view class="rebate-page">
    <!-- 汇总卡 -->
    <view class="summary-card">
      <view class="summary-card__col">
        <text class="summary-card__value">¥{{ summary.balance }}</text>
        <text class="summary-card__label">可提现</text>
      </view>
      <view class="summary-card__col">
        <text class="summary-card__value">¥{{ summary.pending }}</text>
        <text class="summary-card__label">待结算</text>
      </view>
      <view class="summary-card__col">
        <text class="summary-card__value">¥{{ summary.totalEarned }}</text>
        <text class="summary-card__label">累计返利</text>
      </view>
    </view>
    <text class="summary-tip">仅唯品会订单参与返利；订单确认收货并结算后到账</text>

    <!-- 流水列表 -->
    <view class="flow-list">
      <view class="flow-item" v-for="f in flows" :key="f.id">
        <view class="flow-item__icon" :class="'flow-item__icon--' + f.cls"><text>{{ f.icon }}</text></view>
        <view class="flow-item__body">
          <text class="flow-item__title">{{ f.typeText }}</text>
          <text class="flow-item__sub" v-if="f.remark">{{ f.remark }}</text>
          <text class="flow-item__time">{{ f.timeText }}</text>
        </view>
        <text class="flow-item__amount" :class="f.positive ? 'flow-item__amount--in' : 'flow-item__amount--out'">
          {{ f.positive ? '+' : '' }}{{ f.amountYuan }}
        </text>
      </view>

      <view v-if="loaded && flows.length === 0" class="flow-empty">
        <view class="flow-empty__icon">💰</view>
        <text class="flow-empty__text">暂无返利记录</text>
        <text class="flow-empty__tip">从首页购买唯品会商品，确认收货后返利自动到账</text>
      </view>
      <view v-if="loading" class="flow-more"><text>加载中...</text></view>
      <view v-if="loaded && !hasMore && flows.length > 0" class="flow-more"><text>没有更多了</text></view>
    </view>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow, onReachBottom } from '@dcloudio/uni-app'
import { getRebateSummary, getRebateFlows } from '@/utils/api'
import { getUid } from '@/utils/auth'

const summary = ref({ balance: 0, pending: 0, totalEarned: 0 })
const flows = ref([])
const page = ref(1)
const hasMore = ref(true)
const loading = ref(false)
const loaded = ref(false)

/** 流水类型映射（type 见 adp_rebate_flow DDL） */
const TYPE_MAP = {
  1: { text: '待结算', icon: '⏳', cls: 'pending' },
  2: { text: '返利入账', icon: '✓', cls: 'in' },
  3: { text: '退款冲回', icon: '↩', cls: 'back' },
  4: { text: '提现冻结', icon: '❄', cls: 'frozen' },
  5: { text: '提现退回', icon: '↩', cls: 'back' },
}

onShow(() => {
  const uid = getUid()
  if (!uid) return
  page.value = 1
  flows.value = []
  hasMore.value = true
  loaded.value = false
  loadSummary(uid)
  loadFlows(uid, true)
})

async function loadSummary(uid) {
  summary.value = await getRebateSummary(uid)
}

async function loadFlows(uid, reset = false) {
  if (loading.value || (!reset && !hasMore.value)) return
  loading.value = true
  const targetPage = reset ? 1 : page.value + 1
  const res = await getRebateFlows(uid, targetPage)
  const items = res.list.map((f) => {
    const t = TYPE_MAP[f.type] || { text: '其他', icon: '•', cls: 'other' }
    return {
      id: f.id,
      typeText: t.text,
      icon: t.icon,
      cls: t.cls,
      amountYuan: f.amountYuan,
      remark: f.remark || '',
      timeText: (f.create_time || '').replace('T', ' ').slice(0, 16),
      positive: f.amountYuan > 0,
    }
  })
  flows.value = reset ? items : [...flows.value, ...items]
  page.value = res.page || targetPage
  hasMore.value = items.length >= 20
  loading.value = false
  loaded.value = true
}

onReachBottom(() => {
  const uid = getUid()
  if (uid) loadFlows(uid)
})
</script>

<style lang="scss" scoped>
.rebate-page {
  min-height: 100vh;
  background: #F2F2F7;
  padding: 24rpx 32rpx 40rpx;
  box-sizing: border-box;
}

/* ===== 汇总卡 ===== */
.summary-card {
  display: flex;
  background: #FFFFFF;
  border-radius: 24rpx;
  padding: 32rpx 20rpx;
  box-shadow: 0 2rpx 12rpx rgba(0, 0, 0, 0.04);
}
.summary-card__col {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
}
.summary-card__value {
  font-size: 36rpx;
  font-weight: 700;
  color: #34C759;
}
.summary-card__label {
  margin-top: 8rpx;
  font-size: 22rpx;
  color: rgba(60, 60, 67, 0.6);
}
.summary-tip {
  display: block;
  margin-top: 16rpx;
  font-size: 22rpx;
  color: rgba(60, 60, 67, 0.36);
  text-align: center;
}

/* ===== 流水列表 ===== */
.flow-list {
  margin-top: 24rpx;
}
.flow-item {
  display: flex;
  align-items: center;
  background: #FFFFFF;
  border-radius: 24rpx;
  padding: 24rpx 28rpx;
  margin-bottom: 16rpx;
  box-shadow: 0 2rpx 12rpx rgba(0, 0, 0, 0.04);
}
.flow-item__icon {
  width: 72rpx;
  height: 72rpx;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 32rpx;
  flex-shrink: 0;
  background: rgba(118, 118, 128, 0.12);

  &--in { background: rgba(52, 199, 89, 0.12); }
  &--pending { background: rgba(255, 149, 0, 0.12); }
  &--back { background: rgba(255, 59, 48, 0.12); }
}
.flow-item__body {
  flex: 1;
  margin-left: 20rpx;
  overflow: hidden;
}
.flow-item__title {
  display: block;
  font-size: 28rpx;
  font-weight: 600;
  color: #1C1C1E;
}
.flow-item__sub {
  display: block;
  margin-top: 4rpx;
  font-size: 22rpx;
  color: rgba(60, 60, 67, 0.6);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.flow-item__time {
  display: block;
  margin-top: 4rpx;
  font-size: 20rpx;
  color: rgba(60, 60, 67, 0.36);
}
.flow-item__amount {
  font-size: 30rpx;
  font-weight: 700;
  flex-shrink: 0;

  &--in { color: #34C759; }
  &--out { color: #FF3B30; }
}

/* ===== 空/加载状态 ===== */
.flow-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 120rpx 0;

  &__icon { font-size: 88rpx; margin-bottom: 24rpx; }
  &__text { font-size: 28rpx; color: rgba(60, 60, 67, 0.6); }
  &__tip { margin-top: 12rpx; font-size: 22rpx; color: rgba(60, 60, 67, 0.36); }
}
.flow-more {
  text-align: center;
  padding: 30rpx 0;
  font-size: 26rpx;
  color: rgba(60, 60, 67, 0.36);
}
</style>
