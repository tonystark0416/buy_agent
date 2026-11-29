/**
 * 返利控制器（C 端，v1.19 P1）
 * uid 传参鉴权（与 /api/order/getList 同惯例；P2 提现接口再收紧）
 */

const rebateService = require('../services/rebateService');
const withdrawService = require('../services/withdrawService');
const { ok } = require('../utils/response.js');

/** GET /api/rebate/summary?uid= 用户返利汇总（余额/待结算/累计） */
async function getSummary(req, res) {
    const uid = req.query.uid;
    if (!uid) return res.status(400).json({ code: 400, msg: '缺少 uid', data: null });
    const data = await rebateService.getSummary(uid);
    return ok(req, res, data);
}

/** GET /api/rebate/flows?uid=&page= 返利流水分页 */
async function getFlows(req, res) {
    const uid = req.query.uid;
    if (!uid) return res.status(400).json({ code: 400, msg: '缺少 uid', data: null });
    const page = Math.max(1, Number(req.query.page) || 1);
    const data = await rebateService.listFlows(uid, page);
    return ok(req, res, data);
}

/** GET /api/rebate/orders?uid=&page= 返利订单明细（哪些订单返了多少） */
async function getRebateOrders(req, res) {
    const uid = req.query.uid;
    if (!uid) return res.status(400).json({ code: 400, msg: '缺少 uid', data: null });
    const page = Math.max(1, Number(req.query.page) || 1);
    const data = await rebateService.listRebateOrders(uid, page);
    return ok(req, res, data);
}

// ==================== 提现（v1.20 P2/P3） ====================

/** POST /api/rebate/withdraw {uid, amount(分)} 发起提现 */
async function applyWithdraw(req, res) {
    const { uid, amount } = req.body || {};
    if (!uid || !amount) return res.status(400).json({ code: 400, msg: '缺少 uid 或 amount', data: null });
    try {
        const data = await withdrawService.applyWithdraw({ uid: Number(uid), amountFen: Math.round(Number(amount)) });
        return ok(req, res, data);
    } catch (err) {
        const status = err.status || 500;
        return res.status(status).json({ code: err.code || status, msg: err.message, data: null });
    }
}

/** GET /api/rebate/withdraw/list?uid=&page= 提现记录分页 */
async function getWithdrawList(req, res) {
    const uid = req.query.uid;
    if (!uid) return res.status(400).json({ code: 400, msg: '缺少 uid', data: null });
    const page = Math.max(1, Number(req.query.page) || 1);
    const data = await withdrawService.listWithdraws(Number(uid), page);
    return ok(req, res, data);
}

module.exports = { getSummary, getFlows, getRebateOrders, applyWithdraw, getWithdrawList };
