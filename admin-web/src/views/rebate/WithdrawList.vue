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
      <el-form-item label="来源">
        <el-select v-model="query.source" placeholder="全部" clearable style="width: 140px;" @change="loadList(1)">
          <el-option label="用户提现" value="user" />
          <el-option label="人工转账" value="admin" />
        </el-select>
      </el-form-item>
      <el-form-item label="用户ID">
        <el-input v-model="query.uid" placeholder="用户ID" clearable style="width: 140px;" @keyup.enter="loadList(1)" />
      </el-form-item>
      <el-form-item>
        <el-button type="primary" @click="loadList(1)">查询</el-button>
        <el-button type="success" @click="initVisible = true">发起转账</el-button>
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
      <el-table-column label="来源" width="100">
        <template #default="{ row }">
          <el-tag v-if="row.source === 'admin'" type="danger" effect="plain">人工转账</el-tag>
          <el-tag v-else type="info" effect="plain">用户提现</el-tag>
        </template>
      </el-table-column>
      <el-table-column prop="openid" label="收款 openid" min-width="220" show-overflow-tooltip />
      <el-table-column prop="wx_bill_no" label="微信批次单号" min-width="200" show-overflow-tooltip />
      <el-table-column prop="fail_reason" label="失败原因" min-width="180" show-overflow-tooltip />
      <el-table-column prop="remark" label="人工备注" min-width="180" show-overflow-tooltip />
      <el-table-column prop="create_time" label="申请时间" width="170" />
      <el-table-column prop="finish_time" label="完成时间" width="170" />
      <el-table-column label="操作" width="200" fixed="right">
        <template #default="{ row }">
          <el-button
            v-if="row.status === 0"
            link
            type="primary"
            :loading="actingId === row.id"
            @click="onRefresh(row)"
          >刷新状态</el-button>
          <el-button v-if="row.status === 0" link type="success" @click="onSettle(row)">人工到账</el-button>
          <el-button v-if="row.status === 0" link type="danger" @click="onRefund(row)">人工退回</el-button>
          <el-button v-if="row.status === 2" link type="warning" @click="onRetry(row)">重新打款</el-button>
          <el-button v-if="row.status === 2" link type="success" @click="onSettle(row)">人工到账</el-button>
          <span v-if="row.status === 1">-</span>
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
  <!-- 发起转账弹窗（v1.23） -->
  <el-dialog v-model="initVisible" title="对用户发起转账" width="440px">
    <el-alert
      type="warning"
      :closable="false"
      show-icon
      title="资金直接从微信商户号出账（人工客服转账），不扣减用户返利余额；新版通道下用户需在微信里确认收款，24h 未确认自动退回"
      style="margin-bottom: 16px;"
    />
    <el-form label-width="80px">
      <el-form-item label="用户 ID" required>
        <el-input v-model.number="initForm.uid" placeholder="adp_user.id（后台用户管理可查）" />
      </el-form-item>
      <el-form-item label="金额(元)" required>
        <el-input v-model="initForm.amountYuan" placeholder="如 1.00（最低 1 元）" />
      </el-form-item>
      <el-form-item label="备注">
        <el-input v-model="initForm.remark" type="textarea" :rows="2" placeholder="落库到人工备注列（如：测试打款流程）" />
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="initVisible = false">取消</el-button>
      <el-button type="primary" :loading="initSubmitting" @click="onInitiate">确认发起</el-button>
    </template>
  </el-dialog>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { getWithdrawList, refreshWithdraw, retryWithdraw, settleWithdraw, refundWithdraw, initiateWithdraw } from '../../api/rebate'

const STATUS_MAP = { 0: '处理中', 1: '已到账', 2: '已退回' }
const statusText = (s) => STATUS_MAP[s] ?? String(s ?? '-')
const statusTagType = (s) => (s === 1 ? 'success' : s === 2 ? 'danger' : 'warning')

const query = reactive({ page: 1, pageSize: 20, status: '', uid: '', source: '' })
const list = ref([])
const total = ref(0)
const loading = ref(false)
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
  actingId.value = row.id
  try {
    const { data } = await refreshWithdraw(row.id)
    ElMessage.success(data.msg || '已刷新')
    loadList()
  } catch (err) {
    ElMessage.error(err.response?.data?.msg || '刷新失败')
  } finally {
    actingId.value = null
  }
}

// ==================== 人工打款（v1.22） ====================
const actingId = ref(null)

/** 人工操作通用：确认弹窗（可填备注）→ 调接口 → 刷新 */
async function manualAction(row, { title, tip, confirmText, action, needRemark = true }) {
  try {
    const { value } = await ElMessageBox.prompt(needRemark ? `确认${title}？${tip}\n可填写操作备注（会展示给用户核对）` : `确认${title}？${tip}`, title, {
      confirmButtonText: confirmText || '确认',
      cancelButtonText: '取消',
      inputPlaceholder: '备注（选填）',
      inputValue: '',
    })
    actingId.value = row.id
    const { data } = await action(row.id, (value || '').trim())
    ElMessage.success(data.msg || '操作成功')
    loadList()
  } catch (err) {
    if (err === 'cancel' || err?.message === 'cancel') return
    if (err?.response) ElMessage.error(err.response.data?.msg || '操作失败')
    else if (err?.message && err !== 'cancel') console.log('已取消')
  } finally {
    actingId.value = null
  }
}

function onRetry(row) {
  const isAdmin = row.source === 'admin'
  manualAction(row, {
    title: '重新打款',
    tip: isAdmin
      ? `将向用户 ${row.phone || row.uid} 重新发起 ￥${(row.amount / 100).toFixed(2)} 人工转账（资金从商户号出账，不涉及返利余额）`
      : `将向用户 ${row.phone || row.uid} 重新发起 ￥${(row.amount / 100).toFixed(2)} 微信转账（会重新冻结其余额）`,
    action: (id, remark) => retryWithdraw(id, { remark }),
  })
}

function onSettle(row) {
  const isAdmin = row.source === 'admin'
  manualAction(row, {
    title: '人工核销到账',
    tip: isAdmin
      ? `确认用户已收到 ￥${(row.amount / 100).toFixed(2)} 人工转账？核销后单据标记为已到账（不涉及返利余额）`
      : `请确认已在微信商户平台向用户 ${row.phone || row.uid} 打款 ￥${(row.amount / 100).toFixed(2)}；核销后单据标记为已到账，资金扣减不可逆`,
    action: (id, remark) => settleWithdraw(id, { remark }),
  })
}

function onRefund(row) {
  const isAdmin = row.source === 'admin'
  manualAction(row, {
    title: '人工退回',
    tip: isAdmin
      ? `确认退回该 ￥${(row.amount / 100).toFixed(2)} 人工转账单？（不涉及返利余额，未确认资金仍在商户号）`
      : `将把 ￥${(row.amount / 100).toFixed(2)} 冻结金额退回用户 ${row.phone || row.uid} 余额`,
    action: (id, remark) => refundWithdraw(id, { remark }),
  })
}

// ==================== 发起转账（v1.23） ====================
const initVisible = ref(false)
const initSubmitting = ref(false)
const initForm = reactive({ uid: '', amountYuan: '', remark: '' })

async function onInitiate() {
  const uid = Number(initForm.uid)
  const amountFen = Math.round(Number(initForm.amountYuan) * 100)
  if (!uid || uid <= 0) return ElMessage.warning('请填写用户 ID')
  if (!amountFen || amountFen <= 0) return ElMessage.warning('请填写金额')
  initSubmitting.value = true
  try {
    const { data } = await initiateWithdraw({ uid, amount: amountFen, remark: initForm.remark.trim() })
    ElMessage.success(data.msg || '已发起转账')
    initVisible.value = false
    initForm.uid = ''; initForm.amountYuan = ''; initForm.remark = ''
    loadList()
  } catch (err) {
    ElMessage.error(err.response?.data?.msg || '发起失败')
  } finally {
    initSubmitting.value = false
  }
}

loadList(1)
</script>
