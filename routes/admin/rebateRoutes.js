/**
 * 后台返利/提现路由（v1.20 P2/P3）
 */
const express = require('express');
const router = express.Router();
const withdrawService = require('../../services/withdrawService');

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

module.exports = router;
