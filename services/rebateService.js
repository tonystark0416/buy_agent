/**
 * 唯品会返利服务（v1.19 P1）
 *
 * 业务规则：
 * - 仅唯品会（platform='vip'）；美团业务不参与
 * - 让利比例 R（config.rebate.rate，初定 0.5）：返利金额 = 平台佣金 commission × R
 * - 比例在订单入库时快照到 adp_order.rebate_rate，改配置不影响历史订单
 * - 金额一律「分」（INT），commission（元，DECIMAL）× 100 后取整计算
 *
 * 状态机（跟随唯品联盟订单 status：0不合格 1待定 2已完结）：
 *   1 待定   → rebate_status=1 待结算：pending 增（流水 type=1）
 *   2 已完结 → rebate_status=2 已入账：pending 减、balance 增（流水 type=2）
 *   0 不合格 → rebate_status=3 冲回：balance 减（允许负数挂账）（流水 type=3）
 *
 * 幂等：按订单当前 rebate_status 判定状态迁移，重复同步不重复记账；
 *       流水 uk_order_type 唯一键兜底。
 */

const config = require('../config/config.js');
const rebateModel = require('../models/adpRebateModel.js');

const RATE = config.rebate.rate;

/** 元 → 分（佣金/实付金额入库为 DECIMAL 字符串或数字，统一处理） */
function toFen(v) {
    if (v === null || v === undefined || v === '') return 0;
    return Math.round(Number(v) * 100);
}

/**
 * 订单同步钩子：计算并落账单笔订单返利
 * @param {Object} p
 * @param {string} p.orderSn        - 订单号
 * @param {number|string} p.uid     - adp_order.uid
 * @param {number|string} p.commission - 平台佣金（元）
 * @param {number} p.status         - 唯品订单状态 0/1/2
 * @returns {Promise<boolean>} 是否发生记账
 */
async function applyOrderRebate({ orderSn, uid, commission, status }) {
    if (!orderSn || !uid || platformRate() === 0) return false;

    const existing = await rebateModel.findOrderRebate(orderSn);
    const prevStatus = existing ? existing.rebate_status : 0;

    // 状态机目标
    let target;
    if (status === 1) target = 1;      // 待定 → 待结算
    else if (status === 2) target = 2; // 已完结 → 已入账
    else target = 3;                   // 0 不合格 → 冲回

    if (prevStatus === target) return false; // 无迁移，跳过

    // 返利金额：按结算态用实付佣金；待定态佣金也可能变，都按当前 commission 计算
    const rate = RATE;
    const amount = Math.round(toFen(commission) * rate);

    // 首次见到该订单：先建账户行
    if (!prevStatus) await rebateModel.ensureAccount(uid);

    try {
        if (target === 1) {
            // 待结算：pending 增
            if (prevStatus === 0) {
                const after = await rebateModel.applyAccountDelta(uid, 0, amount);
                await rebateModel.createFlow({ uid, orderSn, type: 1, amount, pendingAfter: after && after.pending, remark: '待结算' });
            }
        } else if (target === 2) {
            // 已入账：从待结算转，或首次直接入账
            if (prevStatus === 1) {
                const after = await rebateModel.applyAccountDelta(uid, amount, -amount);
                await rebateModel.createFlow({ uid, orderSn, type: 2, amount, balanceAfter: after && after.balance, remark: '返利入账' });
            } else {
                const after = await rebateModel.applyAccountDelta(uid, amount, 0);
                await rebateModel.createFlow({ uid, orderSn, type: 2, amount, balanceAfter: after && after.balance, remark: '返利入账（未经历待结算）' });
            }
        } else {
            // 冲回：从已入账 → balance 减（负流水）；从待结算 → pending 减
            if (prevStatus === 2) {
                const after = await rebateModel.applyAccountDelta(uid, -amount, 0);
                await rebateModel.createFlow({ uid, orderSn, type: 3, amount: -amount, balanceAfter: after && after.balance, remark: '退款冲回' });
            } else if (prevStatus === 1) {
                const after = await rebateModel.applyAccountDelta(uid, 0, -amount);
                await rebateModel.createFlow({ uid, orderSn, type: 3, amount: -amount, pendingAfter: after && after.pending, remark: '待结算冲回' });
            }
        }

        await rebateModel.updateOrderRebate({ orderSn, rate, amount, status: target });
        return true;
    } catch (err) {
        // 唯一键冲突 = 并发重复同步，视为幂等成功
        if (err && err.code === 'ER_DUP_ENTRY') return false;
        throw err;
    }
}

function platformRate() {
    return RATE;
}

/**
 * 用户返利汇总（个人中心）
 */
async function getSummary(uid) {
    await rebateModel.ensureAccount(uid);
    const account = await rebateModel.findAccount(uid);
    return {
        balance: account ? account.balance : 0,          // 可提现（分）
        pending: account ? account.pending : 0,          // 待结算（分）
        totalEarned: account ? account.total_earned : 0, // 累计（分）
        withdrawable: (account ? account.balance : 0) >= config.rebate.minWithdrawAmount,
        minWithdrawAmount: config.rebate.minWithdrawAmount,
    };
}

/**
 * 返利流水分页
 */
async function listFlows(uid, page = 1, pageSize = 20) {
    const offset = (page - 1) * pageSize;
    const [rows, total] = await Promise.all([
        rebateModel.listFlowsByUid(uid, offset, pageSize),
        rebateModel.countFlowsByUid(uid),
    ]);
    return { list: rows, total, page, pageSize };
}

/**
 * 返利订单明细分页（哪些订单返了多少）
 */
async function listRebateOrders(uid, page = 1, pageSize = 20) {
    const offset = (page - 1) * pageSize;
    const rows = await rebateModel.listRebateOrdersByUid(uid, offset, pageSize);
    return { list: rows, page, pageSize };
}

module.exports = {
    applyOrderRebate,
    getSummary,
    listFlows,
    listRebateOrders,
};
