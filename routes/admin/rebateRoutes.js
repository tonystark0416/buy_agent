/**
 * 后台返利/提现路由（v1.20 P2/P3）
 */
const express = require('express');
const router = express.Router();
const withdrawService = require('../../services/withdrawService');
const { adminWriteAuth } = require('../../middleware/adminAuth');

/** GET /api/admin/rebate/withdraws?status=&uid=&page= 提现单分页 */
router.get('/withdraws', async (req, res) => {
    try {
        const data = await withdrawService.adminListWithdraws(req.query);
        res.json({ code: 200, msg: 'ok', data });
    } catch (err) {
        res.status(500).json({ code: 500, msg: err.message, data: null });
    }
});

/** POST /api/admin/rebate/withdraws/:id/refresh 查询微信批次终态并回写记账 */
router.post('/withdraws/:id/refresh', async (req, res) => {
    try {
        const data = await withdrawService.refreshWithdraw(Number(req.params.id));
        res.json({ code: 200, msg: data.message, data });
    } catch (err) {
        const status = err.status || 500;
        res.status(status).json({ code: status, msg: err.message, data: null });
    }
});

// ==================== 人工打款（v1.22，写权限） ====================

/** 人工操作公共处理：操作人取自 admin token，remark 取 body */
function manualHandler(action) {
    return async (req, res) => {
        try {
            const operator = (req.admin && req.admin.username) || 'admin';
            const remark = String((req.body && req.body.remark) || '').slice(0, 200);
            const data = await action(Number(req.params.id), operator, remark);
            res.json({ code: 200, msg: data.message || 'ok', data });
        } catch (err) {
            const status = err.status || 500;
            res.status(status).json({ code: status, msg: err.message, data: null });
        }
    };
}

/** POST /withdraws/initiate 后台对用户直接发起转账（测试/补打，v1.23） */
router.post('/withdraws/initiate', adminWriteAuth, async (req, res) => {
    try {
        const operator = (req.admin && req.admin.username) || 'admin';
        const { uid, amount, remark } = req.body || {};
        const data = await withdrawService.adminInitiateWithdraw({
            uid, amountFen: amount, operator, remark: String(remark || '').slice(0, 200),
        });
        res.json({ code: 200, msg: data.message || 'ok', data });
    } catch (err) {
        const status = err.status || 500;
        res.status(status).json({ code: status, msg: err.message, data: null });
    }
});

/** POST /:id/retry 重新打款（失败单） */
router.post('/withdraws/:id/retry', adminWriteAuth, manualHandler(
    (id, operator) => withdrawService.retryWithdraw(id, operator)
));

/** POST /:id/settle 人工核销到账（处理中卡单/线下已打款） */
router.post('/withdraws/:id/settle', adminWriteAuth, manualHandler(withdrawService.manualSettle));

/** POST /:id/refund 人工退回（处理中卡单） */
router.post('/withdraws/:id/refund', adminWriteAuth, manualHandler(withdrawService.manualRefund));

module.exports = router;
