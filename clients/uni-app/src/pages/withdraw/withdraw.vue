<template>
  <view class="withdraw-page">
    <!-- 余额卡 -->
    <view class="balance-card">
      <text class="balance-card__label">可提现余额（元）</text>
      <text class="balance-card__value">{{ balance }}</text>
      <view class="balance-card__actions" @tap="goFlows">
        <text>返利明细 ›</text>
      </view>
    </view>

    <!-- 申请表单 -->
    <view class="form-card">
      <view class="form-card__row">
        <text class="form-card__currency">￥</text>
        <input
          class="form-card__input"
          type="digit"
          v-model="amount"
          placeholder="提现金额"
        />
        <text class="form-card__all" @tap="fillAll">全部</text>
      </view>
      <text class="form-card__tip">最低提现 {{ minAmount }} 元；打款到微信零钱（需微信收款确认），失败金额自动退回余额</text>
      <button class="form-card__btn" :disabled="submitting" @tap="onSubmit">
        {{ submitting ? '提交中...' : '申请提现' }}
      </button>
    </view>

    <!-- 提现记录 -->
    <view class="record-list">
      <view class="record-item" v-for="w in records" :key="w.id">
        <view class="record-item__body">
          <text class="record-item__title">提现</text>
          <text class="record-item__time">{{ timeText(w.create_time) }}</text>
        </view>
        <view class="record-item__right">
          <text class="record-item__amount">￥{{ w.amountYuan }}</text>
          <text class="record-item__status" :class="'record-item__status--' + statusCls(w.status)">{{ statusText(w.status) }}</text>
        </view>
      </view>
      <view v-if="loaded && records.length === 0" class="record-empty">
        <text>暂无提现记录</text>
      </view>
    </view>
  </view>
</template>

<script setup>
import { ref } from 'vue'
import { onShow } from '@dcloudio/uni-app'
import { getRebateSummary, applyRebateWithdraw, getRebateWithdrawList } from '@/utils/api'
import { getUid, ensureLogin } from '@/utils/auth'

const balance = ref(0)
const minAmount = ref(1)
const amount = ref('')
const submitting = ref(false)
const records = ref([])
const loaded = ref(false)

const WITHDRAW_STATUS = { 0: '处理中', 1: '已到账', 2: '已退回' }
const statusText = (s) => WITHDRAW_STATUS[s] || '处理中'
const statusCls = (s) => (s === 1 ? 'ok' : s === 2 ? 'back' : 'doing')
const timeText = (t) => (t || '').replace('T', ' ').slice(0, 16)

onShow(async () => {
  if (!ensureLogin()) return
  await loadSummary()
  await loadRecords()
})

async function loadSummary() {
  const s = await getRebateSummary(getUid())
  balance.value = s.balance
  minAmount.value = Math.max(0.01, s.minWithdrawAmount || 1)
}

async function loadRecords() {
  const res = await getRebateWithdrawList(getUid(), 1)
  records.value = res.list
  loaded.value = true
}

function fillAll() {
  amount.value = String(balance.value)
}

async function onSubmit() {
  const amountYuan = Number(amount.value)
  if (!amountYuan || amountYuan <= 0) {
    uni.showToast({ title: '请输入提现金额', icon: 'none' })
    return
  }
  if (amountYuan < minAmount.value) {
    uni.showToast({ title: `最低提现 ${minAmount.value} 元`, icon: 'none' })
    return
  }
  if (submitting.value) return
  submitting.value = true

  const res = await applyRebateWithdraw(getUid(), Math.round(amountYuan * 100))
  submitting.value = false

  if (res.code === 200) {
    uni.showToast({ title: '已提交，打款处理中', icon: 'success' })
    amount.value = ''
    loadSummary()
    loadRecords()
  } else {
    uni.showModal({ title: '提现失败', content: res.msg || '请稍后再试', showCancel: false })
  }
}

function goFlows() {
  uni.navigateTo({ url: '/pages/rebate/rebate' })
}
</script>

<style lang="scss" scoped>
.withdraw-page {
  min-height: 100vh;
  background: #F2F2F7;
  padding: 24rpx 32rpx 40rpx;
  box-sizing: border-box;
}

/* ===== 余额卡 ===== */
.balance-card {
  background: linear-gradient(135deg, #34C759, #248A3D);
  border-radius: 24rpx;
  padding: 40rpx 36rpx;
  color: #FFFFFF;
  display: flex;
  flex-direction: column;

  &__label { font-size: 24rpx; opacity: 0.9; }
  &__value { margin-top: 12rpx; font-size: 72rpx; font-weight: 700; }
  &__actions {
    margin-top: 20rpx;
    font-size: 24rpx;
    opacity: 0.85;
    text-decoration: underline;
  }
}

/* ===== 表单卡 ===== */
.form-card {
  margin-top: 24rpx;
  background: #FFFFFF;
  border-radius: 24rpx;
  padding: 28rpx;
  box-shadow: 0 2rpx 12rpx rgba(0, 0, 0, 0.04);

  &__row {
    display: flex;
    align-items: center;
    border-bottom: 1rpx solid rgba(60, 60, 67, 0.12);
    padding-bottom: 20rpx;
  }
  &__currency { font-size: 48rpx; font-weight: 700; color: #1C1C1E; margin-right: 12rpx; }
  &__input { flex: 1; font-size: 44rpx; font-weight: 600; color: #1C1C1E; }
  &__all { font-size: 26rpx; color: #007AFF; padding: 8rpx 16rpx; }
  &__tip {
    display: block;
    margin-top: 20rpx;
    font-size: 22rpx;
    color: rgba(60, 60, 67, 0.36);
    line-height: 1.5;
  }
  &__btn {
    margin-top: 28rpx;
    background: #34C759;
    color: #FFFFFF;
    font-size: 30rpx;
    font-weight: 600;
    border-radius: 44rpx;
  }
}

/* ===== 提现记录 ===== */
.record-list { margin-top: 32rpx; }

.record-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  background: #FFFFFF;
  border-radius: 24rpx;
  padding: 24rpx 28rpx;
  margin-bottom: 16rpx;
  box-shadow: 0 2rpx 12rpx rgba(0, 0, 0, 0.04);

  &__title { display: block; font-size: 28rpx; font-weight: 600; color: #1C1C1E; }
  &__time { display: block; margin-top: 6rpx; font-size: 20rpx; color: rgba(60, 60, 67, 0.36); }
  &__right { text-align: right; }
  &__amount { display: block; font-size: 30rpx; font-weight: 700; color: #1C1C1E; }
  &__status {
    display: inline-block;
    margin-top: 6rpx;
    font-size: 20rpx;
    padding: 2rpx 12rpx;
    border-radius: 8rpx;

    &--ok { color: #34C759; background: rgba(52, 199, 89, 0.12); }
    &--doing { color: #FF9500; background: rgba(255, 149, 0, 0.12); }
    &--back { color: #FF3B30; background: rgba(255, 59, 48, 0.12); }
  }
}

.record-empty {
  text-align: center;
  padding: 80rpx 0;
  font-size: 26rpx;
  color: rgba(60, 60, 67, 0.36);
}
</style>
