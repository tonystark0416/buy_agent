<template>
  <div class="withdraw-list">
    <!-- 筛选 -->
    <el-form inline>
      <el-form-item label="状态">
        <el-select v-model="query.status" placeholder="全部" clearable style="width: 140px;" @change="loadList(1)">
          <el-option label="处理中" :value="0" />
          <el-option label="已到账" :value="1" />
          <el-option label="已退回" :value="2" />
        </el-select>
      </el-form-item>
      <el-form-item label="用户ID">
        <el-input v-model="query.uid" placeholder="用户ID" clearable style="width: 140px;" @keyup.enter="loadList(1)" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" @click="loadList(1)">查询</el-button>
      </el-form-item>
    </el-form>

    <!-- 列表 -->
    <el-table v-loading="loading" :data="list" stripe>
      <el-table-column prop="id" label="单号ID" width="90" />
      <el-table-column prop="uid" label="用户ID" width="90" />
      <el-table-column prop="phone" label="手机号" min-width="130" />
      <el-table-column label="金额" width="110" align="right">
        <template #default="{ row }">￥{{ (row.amount / 100).toFixed(2) }}</template>
      </el-table-column>
      <el-table-column label="状态" width="100">
        <template #default="{ row }">
          <el-tag :type="statusTagType(row.status)" effect="plain">{{ statusText(row.status) }}</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="openid" label="收款 openid" min-width="220" show-overflow-tooltip />
      <el-table-column prop="wx_bill_no" label="微信批次单号" min-width="200" show-overflow-tooltip />
      <el-table-column prop="fail_reason" label="失败原因" min-width="180" show-overflow-tooltip />
      <el-table-column prop="create_time" label="申请时间" width="170" />
      <el-table-column prop="finish_time" label="完成时间" width="170" />
      <el-table-column label="操作" width="120" fixed="right">
        <template #default="{ row }">
          <el-button
            v-if="row.status === 0"
            link
            type="primary"
            :loading="refreshingId === row.id"
            @click="onRefresh(row)"
          >刷新状态</el-button>
          <span v-else>-</span>
        </template>
      </el-table-column>
      <template #empty>
        <el-empty description="暂无提现单" />
      </template>
    </el-table>

    <!-- 分页 -->
    <el-pagination
      v-model:current-page="query.page"
      :page-size="query.pageSize"
      :total="total"
      layout="total, prev, pager, next"
      style="margin-top: 16px; justify-content: flex-end;"
      @current-change="loadList"
    />
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { getWithdrawList, refreshWithdraw } from '../../api/rebate'

const STATUS_MAP = { 0: '处理中', 1: '已到账', 2: '已退回' }
const statusText = (s) => STATUS_MAP[s] ?? String(s ?? '-')
const statusTagType = (s) => (s === 1 ? 'success' : s === 2 ? 'danger' : 'warning')

const query = reactive({ page: 1, pageSize: 20, status: '', uid: '' })
const list = ref([])
const total = ref(0)
const loading = ref(false)
const refreshingId = ref(null)

async function loadList(page) {
  loading.value = true
  try {
    const { data } = await getWithdrawList({ ...query, page: page || query.page })
    list.value = data.data.list
    total.value = data.data.total
    query.page = data.data.page
  } finally {
    loading.value = false
  }
}

async function onRefresh(row) {
  refreshingId.value = row.id
  try {
    const { data } = await refreshWithdraw(row.id)
    ElMessage.success(data.msg || '已刷新')
    loadList()
  } catch (err) {
    ElMessage.error(err.response?.data?.msg || '刷新失败')
  } finally {
    refreshingId.value = null
  }
}

loadList(1)
</script>
