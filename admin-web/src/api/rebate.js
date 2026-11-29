import request from './request'

/**
 * 提现单分页
 * @param {object} params { page, pageSize, status(0/1/2), uid }
 */
export const getWithdrawList = (params) => request.get('/rebate/withdraws', { params })

/** 查询微信批次终态并回写记账 */
export const refreshWithdraw = (id) => request.post(`/rebate/withdraws/${id}/refresh`)
