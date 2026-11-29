import request from './request'

/**
 * 提现单分页
 * @param {object} params { page, pageSize, status(0/1/2), uid }
 */
export const getWithdrawList = (params) => request.get('/rebate/withdraws', { params })

/** 查询微信批次终态并回写记账 */
export const refreshWithdraw = (id) => request.post(`/rebate/withdraws/${id}/refresh`)

/** 后台对用户直接发起转账（v1.23） */
export const initiateWithdraw = ({ uid, amount, remark }) => request.post('/rebate/withdraws/initiate', { uid, amount, remark })

/** 重新打款（失败单，v1.22） */
export const retryWithdraw = (id, { remark } = {}) => request.post(`/rebate/withdraws/${id}/retry`, { remark })

/** 人工核销到账（处理中卡单/线下已打款，v1.22） */
export const settleWithdraw = (id, { remark } = {}) => request.post(`/rebate/withdraws/${id}/settle`, { remark })

/** 人工退回（处理中卡单，v1.22） */
export const refundWithdraw = (id, { remark } = {}) => request.post(`/rebate/withdraws/${id}/refund`, { remark })
