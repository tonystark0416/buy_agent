/**
 * 提现服务（v1.20 P2/P3）
 *
 * 资金流（对应 adp_rebate_account 与 adp_withdraw）：
 *   申请   → 校验（最低额/限额/余额/openid）→ balance→frozen 冻结（流水 type=4 负记录）
 *          → 调微信商家转账 → 受理成功：单据 status=0 处理中（等微信批次终态）
 *                          → 受理失败：frozen→balance 回滚 + 流水 type=5 + 单据 status=2
 *   回写   → 查询微信批次（admin「刷新」或后续定时任务）：
 *            SUCCESS → frozen 核销（流水不新增），单据 status=1
 *            FAIL/CLOSED → frozen→balance 回滚 + 流水 type=5，单据 status=2
 *
 * 幂等：
 *   - out_batch_no = `WD{uid}{毫秒}`，uk_wx_bill_no 唯一
 *   - 微信批次单号重复发起返回原批次，不会重复打款
 */

const config = require('../config/config.js');
const rebateModel = require('../models/adpRebateModel.js');
const userAuthModel = require('../models/adpUserAuthModel.js');
const wxTransfer = require('./wxTransferService.js');

const MAX_PAGE_SIZE = 50;

/** 生成商户批次单号：WD + uid + 毫秒（≤64 字符，微信侧全局唯一） */
function genBillNo(uid) {
    return `WD${uid}${Date.now()}`;
}

/**
 * 用户申请提现
 * @param {Object} p
 * @param {number} p.uid
 * @param {number} p.amountFen - 提现金额（分）
 * @returns {Promise<Object>} { withdrawId, status }；受理失败时 status=2（已回滚）
 */
async function applyWithdraw({ uid, amountFen }) {
    if (!uid || !Number.isInteger(Number(amountFen))) {
        const err = new Error('参数不合法');
        err.status = 400;
        throw err;
    }
    const amount = Number(amountFen);

    // 1) 打款通道开关
    if (!wxTransfer.enabled()) {
        const err = new Error('提现通道暂未开通，请稍后再试');
        err.status = 503;
        throw err;
    }

    // 2) 最低额
    if (amount < config.rebate.minWithdrawAmount) {
        const err = new Error(`最低提现额为 ${(config.rebate.minWithdrawAmount / 100).toFixed(2)} 元`);
        err.status = 400;
        throw err;
    }

    // 3) 当日限额（次数/总额，失败回滚单不计）
    const today = await rebateModel.todayWithdrawStats(uid);
    if (today.count >= config.rebate.dailyWithdrawCount) {
        const err = new Error(`今日提现次数已达上限（${config.rebate.dailyWithdrawCount} 次）`);
        err.status = 429;
        throw err;
    }
    if (today.total + amount > config.rebate.dailyWithdrawAmount) {
        const err = new Error(`今日提现总额已达上限（${(config.rebate.dailyWithdrawAmount / 100).toFixed(2)} 元）`);
        err.status = 429;
        throw err;
    }

    // 4) 收款 openid（小程序渠道绑定；未绑提示先在小程序登录一次）
    const openid = await userAuthModel.getOpenidByUser(uid, 'wx_mini');
    if (!openid) {
        const err = new Error('请先在值物小程序登录一次完成微信授权，再发起提现');
        err.status = 400;
        err.code = 'OPENID_NOT_BOUND';
        throw err;
    }

    // 5) 冻结（余额安全检查在 SQL WHERE 内，并发安全）
    const after = await rebateModel.applyFrozenDelta(uid, -amount, amount);
    if (!after) {
        const err = new Error('可提现余额不足');
        err.status = 400;
        throw err;
    }

    // 6) 建单 + 发起转账
    const wxBillNo = genBillNo(uid);
    const withdraw = await rebateModel.createWithdraw({ uid, amount, openid, wxBillNo });
    const outDetailNo = `D${wxBillNo}`;

    try {
        await wxTransfer.initiateTransfer({
            outBatchNo: wxBillNo,
            outDetailNo,
            openid,
            amountFen: amount,
            remark: '值物APP返利提现',
        });
        // 受理成功：保持 status=0 处理中，等批次终态回写
        return { withdrawId: withdraw.id, status: 0, billNo: wxBillNo };
    } catch (err) {
        // 受理失败：回滚 + 记账
        await rebateModel.applyFrozenDelta(uid, amount, -amount);
        await rebateModel.createFlow({
            uid,
            orderSn: null,
            type: 5,
            amount,
            balanceAfter: null,
            remark: `提现退回（发起失败：${String(err.message).slice(0, 80)}）`,
        });
        await rebateModel.updateWithdrawStatus(withdraw.id, { status: 2, failReason: String(err.message).slice(0, 200), finishTime: new Date() });
        const wrapped = new Error(`提现发起失败：${err.message}`);
        wrapped.status = 502;
        throw wrapped;
    }
}

/**
 * 回写单笔提现状态（查询微信批次终态并记账）
 * @returns {Promise<{changed:boolean, status:number|null, message:string}>}
 */
async function refreshWithdraw(withdrawId) {
    const row = await rebateModel.findWithdrawById(withdrawId);
    if (!row) {
        const err = new Error('提现单不存在');
        err.status = 404;
        throw err;
    }
    if (row.status !== 0) {
        return { changed: false, status: row.status, message: '单据已终态，无需刷新' };
    }

    const { batchStatus, detailStatus } = await wxTransfer.queryBatch(row.wx_bill_no);

    // 人工转账单（source=admin）：资金不经过返利账户，终态只改单据状态（v1.25）
    if (row.source === 'admin') {
        if (detailStatus === 'SUCCESS' || batchStatus === 'FINISHED') {
            await rebateModel.updateWithdrawStatus(row.id, { status: 1, finishTime: new Date() });
            return { changed: true, status: 1, message: '人工转账成功（资金从商户号出账，不涉及返利余额）' };
        }
        if (detailStatus === 'FAIL' || detailStatus === 'CLOSED' || batchStatus === 'CLOSED') {
            const reason = (detailStatus || batchStatus) + '（人工转账失败，含用户未确认过期）';
            await rebateModel.updateWithdrawStatus(row.id, { status: 2, failReason: reason, finishTime: new Date() });
            return { changed: true, status: 2, message: reason };
        }
        return { changed: false, status: 0, message: `处理中：${detailStatus || batchStatus}（待用户微信确认收款）` };
    }

    if (detailStatus === 'SUCCESS' || batchStatus === 'FINISHED') {
        // 成功：核销 frozen（balance 不动，冻结时已扣）
        const after = await rebateModel.applyFrozenDelta(row.uid, 0, -row.amount);
        await rebateModel.updateWithdrawStatus(row.id, { status: 1, finishTime: new Date() });
        return { changed: true, status: 1, message: '打款成功', frozenAfter: after && after.frozen };
    }

    if (detailStatus === 'FAIL' || detailStatus === 'CLOSED' || batchStatus === 'CLOSED') {
        // 失败：frozen 回滚 + 补流水
        const after = await rebateModel.applyFrozenDelta(row.uid, row.amount, -row.amount);
        const reason = (detailStatus || batchStatus) + '（微信打款失败）';
        await rebateModel.createFlow({
            uid: row.uid,
            orderSn: null,
            type: 5,
            amount: row.amount,
            balanceAfter: after && after.balance,
            remark: '提现退回（微信打款失败，金额已回余额）',
        });
        await rebateModel.updateWithdrawStatus(row.id, { status: 2, failReason: reason, finishTime: new Date() });
        return { changed: true, status: 2, message: reason, balanceAfter: after && after.balance };
    }

    return { changed: false, status: 0, message: `处理中：batch=${batchStatus} detail=${detailStatus}` };
}

/**
 * 用户提现流水分页
 */
async function listWithdraws(uid, page = 1, pageSize = 20) {
    pageSize = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);
    const offset = (page - 1) * pageSize;
    const [list, total] = await Promise.all([
        rebateModel.listWithdrawsByUid(uid, offset, pageSize),
        rebateModel.countWithdrawsByUid(uid),
    ]);
    return { list, total, page, pageSize };
}

/**
 * 后台提现单分页
 */
async function adminListWithdraws(query = {}) {
    const page = Math.max(1, parseInt(query.page, 10) || 1);
    const pageSize = Math.min(Math.max(1, parseInt(query.pageSize, 10) || 20), MAX_PAGE_SIZE);
    const offset = (page - 1) * pageSize;
    const status = query.status !== undefined && query.status !== '' ? query.status : null;
    const uid = query.uid ? parseInt(query.uid, 10) || null : null;
    const source = query.source === 'user' || query.source === 'admin' ? query.source : null;
    const { list, total } = await rebateModel.listWithdrawsForAdmin({ status, uid, source, offset, limit: pageSize });
    return { list, page, pageSize, total, totalPages: Math.ceil(total / pageSize) };
}

// ==================== 人工打款（v1.22，后台投诉兜底/线上测试） ====================

/**
 * 重新打款（针对失败单 status=2）：重新冻结 → 复用单据换新批次号 → 重新调微信
 * 受理失败：自动回滚 + 流水 type=5 + 单据标失败（与首申失败同路径）
 */
async function retryWithdraw(withdrawId, operator = 'admin') {
    const row = await rebateModel.findWithdrawById(withdrawId);
    if (!row) {
        const err = new Error('提现单不存在');
        err.status = 404;
        throw err;
    }
    if (row.status !== 2) {
        const err = new Error('仅「已退回（失败）」单可重新打款');
        err.status = 400;
        throw err;
    }
    if (!wxTransfer.enabled()) {
        const err = new Error('微信打款通道未开通（未配置 WXPAY_MCHID）');
        err.status = 503;
        throw err;
    }
    const openid = row.openid || await userAuthModel.getOpenidByUser(row.uid, 'wx_mini');
    if (!openid) {
        const err = new Error('该用户未绑定微信 openid，无法打款');
        err.status = 400;
        throw err;
    }

    // 人工转账单不经过返利账户，重试无资金动作（v1.25）；用户提现单重新冻结（SQL 内防超扣）
    if (row.source !== 'admin') {
        const after = await rebateModel.applyFrozenDelta(row.uid, -row.amount, row.amount);
        if (!after) {
            const err = new Error('该用户可提现余额不足，无法重新发起');
            err.status = 400;
            throw err;
        }
    }

    const wxBillNo = genBillNo(row.uid);
    const reset = await rebateModel.resetWithdrawForRetry(row.id, wxBillNo);
    if (!reset) {
        await rebateModel.applyFrozenDelta(row.uid, row.amount, -row.amount);
        const err = new Error('单据状态已变化，请刷新后重试');
        err.status = 409;
        throw err;
    }

    const isAdmin = row.source === 'admin';
    try {
        await wxTransfer.initiateTransfer({
            outBatchNo: wxBillNo,
            outDetailNo: `D${wxBillNo}`,
            openid,
            amountFen: row.amount,
            remark: isAdmin ? '值物APP人工转账' : '值物APP返利提现(人工重试)',
        });
        await rebateModel.updateWithdrawRemark(row.id, `人工重试打款（${operator}）→ 单号 ${wxBillNo}`);
        return { id: row.id, status: 0, billNo: wxBillNo, message: isAdmin ? '已重新发起，等用户微信确认收款' : '已重新发起，等微信批次终态（可用「刷新状态」回查）' };
    } catch (err) {
        if (!isAdmin) {
            await rebateModel.applyFrozenDelta(row.uid, row.amount, -row.amount);
            await rebateModel.createFlow({
                uid: row.uid,
                orderSn: null,
                type: 5,
                amount: row.amount,
                balanceAfter: null,
                remark: `提现退回（人工重试发起失败：${String(err.message).slice(0, 80)}）`,
            });
        }
        await rebateModel.updateWithdrawStatus(row.id, { status: 2, failReason: String(err.message).slice(0, 200), finishTime: new Date() });
        const wrapped = new Error(`重新打款失败：${err.message}`);
        wrapped.status = 502;
        throw wrapped;
    }
}

/**
 * 人工核销到账（处理中卡单 / 投诉线下已在微信商户平台打款）
 * 处理中：核销 frozen；失败单：冻结已回滚 → 直接扣 balance（线下确已打款）
 */
async function manualSettle(withdrawId, operator = 'admin', remark = '') {
    const row = await rebateModel.findWithdrawById(withdrawId);
    if (!row) {
        const err = new Error('提现单不存在');
        err.status = 404;
        throw err;
    }
    if (row.status === 1) {
        const err = new Error('该单已是「已到账」状态，无需核销');
        err.status = 400;
        throw err;
    }

    // 人工转账单：资金不经过返利账户，只改单据状态（v1.25）
    if (row.source === 'admin') {
        await rebateModel.updateWithdrawStatus(row.id, { status: 1, finishTime: new Date() });
        const note = ('人工核销到账（' + operator + '）' + (remark ? '：' + remark : '')).slice(0, 200);
        await rebateModel.updateWithdrawRemark(row.id, note);
        return { id: row.id, status: 1, message: '已人工核销到账（人工转账不涉及返利余额）' };
    }

    let after;
    if (row.status === 0) {
        after = await rebateModel.applyFrozenDelta(row.uid, 0, -row.amount); // 核销冻结
        if (!after) {
            const err = new Error('冻结金额异常（frozen 不足），请先人工退回再处理');
            err.status = 409;
            throw err;
        }
    } else {
        after = await rebateModel.applyFrozenDelta(row.uid, -row.amount, 0); // 直接扣余额
        if (!after) {
            const err = new Error('该用户可提现余额不足，无法核销（请确认线下打款来源）');
            err.status = 400;
            throw err;
        }
    }

    await rebateModel.updateWithdrawStatus(row.id, { status: 1, finishTime: new Date() });
    const note = ('人工核销到账（' + operator + '）' + (remark ? '：' + remark : '')).slice(0, 200);
    await rebateModel.updateWithdrawRemark(row.id, note);
    return { id: row.id, status: 1, message: '已人工核销到账' };
}

/**
 * 人工退回（处理中卡单）：冻结退回余额 + 流水 type=5 + 单据标失败
 */
async function manualRefund(withdrawId, operator = 'admin', remark = '') {
    const row = await rebateModel.findWithdrawById(withdrawId);
    if (!row) {
        const err = new Error('提现单不存在');
        err.status = 404;
        throw err;
    }
    if (row.status !== 0) {
        const err = new Error('仅「处理中」单可人工退回（失败单余额已自动回滚）');
        err.status = 400;
        throw err;
    }

    // 人工转账单：无资金动作，只改单据状态（v1.25）
    if (row.source === 'admin') {
        await rebateModel.updateWithdrawStatus(row.id, { status: 2, failReason: '人工退回', finishTime: new Date() });
        const note = ('人工退回（' + operator + '）' + (remark ? '：' + remark : '')).slice(0, 200);
        await rebateModel.updateWithdrawRemark(row.id, note);
        return { id: row.id, status: 2, message: '已人工退回（人工转账不涉及返利余额；未确认资金已留在商户号）' };
    }

    const after = await rebateModel.applyFrozenDelta(row.uid, row.amount, -row.amount);
    if (!after) {
        const err = new Error('冻结金额异常（frozen 不足），请线下核对后再操作');
        err.status = 409;
        throw err;
    }
    await rebateModel.createFlow({
        uid: row.uid,
        orderSn: null,
        type: 5,
        amount: row.amount,
        balanceAfter: after.balance,
        remark: ('提现退回（人工退回：' + (remark || operator).slice(0, 60) + '）'),
    });
    await rebateModel.updateWithdrawStatus(row.id, { status: 2, failReason: '人工退回', finishTime: new Date() });
    const note = ('人工退回（' + operator + '）' + (remark ? '：' + remark : '')).slice(0, 200);
    await rebateModel.updateWithdrawRemark(row.id, note);
    return { id: row.id, status: 2, message: '已人工退回用户余额' };
}

// ==================== 后台主动发起转账（v1.23，测试/补打） ====================

/**
 * 后台对用户直接发起转账（admin 代发起提现，跳过当日限额——审计靠 remark 落库）
 * 完整走：通道检查 → 最低额 → openid → 冻结 → 建单 → 调微信；受理失败自动回滚
 * @returns {Promise<Object>} { id, status, billNo, message }
 */
async function adminInitiateWithdraw({ uid, amountFen, operator = 'admin', remark = '' }) {
    if (!Number.isInteger(Number(uid)) || Number(uid) <= 0) {
        const err = new Error('用户 ID 不合法');
        err.status = 400;
        throw err;
    }
    const amount = Math.round(Number(amountFen));
    if (!amount || amount <= 0) {
        const err = new Error('金额不合法');
        err.status = 400;
        throw err;
    }
    if (!wxTransfer.enabled()) {
        const err = new Error('微信打款通道未开通（未配置 WXPAY_MCHID）');
        err.status = 503;
        throw err;
    }
    if (amount < config.rebate.minWithdrawAmount) {
        const err = new Error(`低于最低提现额 ${(config.rebate.minWithdrawAmount / 100).toFixed(2)} 元`);
        err.status = 400;
        throw err;
    }
    const openid = await userAuthModel.getOpenidByUser(Number(uid), 'wx_mini');
    if (!openid) {
        const err = new Error(`用户 ${uid} 未绑定微信 openid（需先在值物小程序登录一次）`);
        err.status = 400;
        throw err;
    }

    // 人工客服转账：商户号直接出款，不校验/不扣减用户返利余额（v1.25 资金解耦）
    // 单据仅作审计记录；新版 API 下用户需在微信服务通知确认收款，24h 不确认自动退回
    const wxBillNo = genBillNo(uid);
    const withdraw = await rebateModel.createWithdraw({ uid: Number(uid), amount, openid, wxBillNo, source: 'admin' });

    try {
        await wxTransfer.initiateTransfer({
            outBatchNo: wxBillNo,
            outDetailNo: `D${wxBillNo}`,
            openid,
            amountFen: amount,
            remark: '值物APP人工转账',
        });
        const note = (`后台人工转账（${operator}）${remark ? '：' + remark : ''}`).slice(0, 200);
        await rebateModel.updateWithdrawRemark(withdraw.id, note);
        return {
            id: withdraw.id,
            status: 0,
            billNo: wxBillNo,
            message: config.wxpay.transferMode === 'legacy'
                ? '已发起转账，等微信批次终态（用「刷新状态」回查）'
                : '已发起转账，等用户在微信里确认收款（24h 不确认自动退回），用「刷新状态」回查'
        };
    } catch (err) {
        await rebateModel.updateWithdrawStatus(withdraw.id, { status: 2, failReason: String(err.message).slice(0, 200), finishTime: new Date() });
        const wrapped = new Error(`发起转账失败：${err.message}`);
        wrapped.status = 502;
        throw wrapped;
    }
}

module.exports = {
    applyWithdraw,
    refreshWithdraw,
    listWithdraws,
    adminListWithdraws,
    retryWithdraw,
    manualSettle,
    manualRefund,
    adminInitiateWithdraw,
};
