/**
 * 返利路由（C 端，v1.19）
 * 仅唯品会业务；美团不参与返利
 */

const express = require('express');
const router = express.Router();
const rebateController = require('../controllers/adpRebateController');

router.get('/summary', rebateController.getSummary);   // 用户返利汇总
router.get('/flows', rebateController.getFlows);       // 返利流水分页
router.get('/orders', rebateController.getRebateOrders); // 返利订单明细

// 提现（v1.20 P2/P3）
router.post('/withdraw', express.json(), rebateController.applyWithdraw); // 发起提现
router.get('/withdraw/list', rebateController.getWithdrawList);           // 提现记录分页

module.exports = router;
