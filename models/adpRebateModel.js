/**
 * 返利模型（adp_rebate_account / adp_rebate_flow / adp_order 返利字段）
 *
 * 约定：
 * - 金额一律「分」（INT），展示层 ÷100
 * - 流水表（adp_rebate_flow）为资金账本，只增不改；账户表为余额缓存
 * - 订单返利字段（rebate_rate/rebate_amount/rebate_status）在订单同步时写入
 */

const pool = require('../utils/database.js');

// ==================== 订单返利字段 ====================

/**
 * 写入订单返利字段（订单同步时调用）
 * @param {Object} p
 * @param {string} p.orderSn
 * @param {number} p.rate          - 让利比例快照
 * @param {number} p.amount        - 返利金额（分）
 * @param {number} p.status        - 0无 1待结算 2已入账 3已冲回
 */
async function updateOrderRebate({ orderSn, rate, amount, status }) {
    const sql = `UPDATE adp_order
                 SET rebate_rate = ?, rebate_amount = ?, rebate_status = ?
                 WHERE order_sn = ?`;
    const [result] = await pool.execute(sql, [rate, amount, status, orderSn]);
    return result;
}

/**
 * 查订单现有返利字段（幂等状态机用）
 */
async function findOrderRebate(orderSn) {
    const [rows] = await pool.execute(
        'SELECT uid, commission, status, rebate_rate, rebate_amount, rebate_status FROM adp_order WHERE order_sn = ? LIMIT 1',
        [orderSn]
    );
    return rows[0] || null;
}

// ==================== 账户 ====================

/**
 * 确保账户行存在（无则创建）
 */
async function ensureAccount(uid) {
    await pool.execute(
        'INSERT IGNORE INTO adp_rebate_account (uid) VALUES (?)',
        [uid]
    );
}

/**
 * 账户余额变动（乐观锁，delta 为负即扣减，允许余额为负挂账）
 * @returns {Promise<{balance:number, pending:number}|null>} null=版本冲突
 */
async function applyAccountDelta(uid, balanceDelta, pendingDelta) {
    const sql = `UPDATE adp_rebate_account
                 SET balance = balance + ?,
                     pending = pending + ?,
                     total_earned = total_earned + ?,
                     version = version + 1
                 WHERE uid = ?`;
    const earnedDelta = balanceDelta > 0 ? balanceDelta : 0;
    const [result] = await pool.execute(sql, [balanceDelta, pendingDelta, earnedDelta, uid]);
    if (result.affectedRows === 0) return null;
    const [rows] = await pool.execute(
        'SELECT balance, pending FROM adp_rebate_account WHERE uid = ?',
        [uid]
    );
    return rows[0] || null;
}

/**
 * 查用户账户
 */
async function findAccount(uid) {
    const [rows] = await pool.execute(
        'SELECT uid, balance, pending, frozen, total_earned, total_withdrawn FROM adp_rebate_account WHERE uid = ?',
        [uid]
    );
    return rows[0] || null;
}

// ==================== 流水 ====================

/**
 * 写流水（账本；type 见 DDL 注释）
 * 注意：uk_order_type 唯一约束保证同一订单同类型只一条，重复写入会抛错（幂等闸门）
 */
async function createFlow({ uid, orderSn = null, type, amount, balanceAfter = null, pendingAfter = null, remark = null }) {
    const sql = `INSERT INTO adp_rebate_flow
                 (uid, order_sn, type, amount, balance_after, pending_after, remark)
                 VALUES (?, ?, ?, ?, ?, ?, ?)`;
    const [result] = await pool.execute(sql, [uid, orderSn, type, amount, balanceAfter, pendingAfter, remark]);
    return result;
}

/**
 * 流水分页（倒序）
 */
async function listFlowsByUid(uid, offset = 0, limit = 20) {
    const [rows] = await pool.execute(
        `SELECT id, order_sn, type, amount, balance_after, pending_after, remark, create_time
         FROM adp_rebate_flow WHERE uid = ? ORDER BY id DESC LIMIT ? OFFSET ?`,
        [uid, String(limit), String(offset)]
    );
    return rows;
}

async function countFlowsByUid(uid) {
    const [rows] = await pool.execute(
        'SELECT COUNT(*) AS total FROM adp_rebate_flow WHERE uid = ?',
        [uid]
    );
    return rows[0].total;
}

// ==================== 返利订单列表（C 端「我的返利」商品明细） ====================

/**
 * 用户返利订单分页
 */
async function listRebateOrdersByUid(uid, offset = 0, limit = 20) {
    const [rows] = await pool.execute(
        `SELECT order_sn, goods_name, goods_img_url, platform, order_amount, commission,
                rebate_rate, rebate_amount, rebate_status, create_time, update_time
         FROM adp_order
         WHERE uid = ? AND platform = 'vip' AND rebate_amount IS NOT NULL
         ORDER BY update_time DESC LIMIT ? OFFSET ?`,
        [uid, String(limit), String(offset)]
    );
    return rows;
}

// ==================== 提现（v1.20 P2/P3） ====================

/**
 * 冻结变动（提现）：balance/frozen 一起增减，带余额安全检查
 * 冻结：balanceDelta=-amt, frozenDelta=+amt（WHERE balance >= amt 防超扣）
 * 解冻回滚：balanceDelta=+amt, frozenDelta=-amt
 * 打款成功核销：balanceDelta=0, frozenDelta=-amt（amt 为正数）
 */
async function applyFrozenDelta(uid, balanceDelta, frozenDelta) {
    // 冻结方向需检查余额充足；回滚/核销方向 frozen 不会为负（账务保证）
    const guard = balanceDelta < 0 ? ' AND balance + ? >= 0' : '';
    const params = balanceDelta < 0 ? [balanceDelta, -balanceDelta, frozenDelta, uid] : [balanceDelta, frozenDelta, uid];
    const sql = `UPDATE adp_rebate_account
                 SET balance = balance + ?,
                     frozen = frozen + ?,
                     version = version + 1
                 WHERE uid = ?${guard}`;
    const [result] = await pool.execute(sql, params);
    if (result.affectedRows === 0) return null; // 余额不足或无账户行
    const [rows] = await pool.execute(
        'SELECT balance, pending, frozen FROM adp_rebate_account WHERE uid = ?',
        [uid]
    );
    return rows[0] || null;
}

/** 建提现单（source: user=用户申请 / admin=后台人工转账，v1.24 区分来源） */
async function createWithdraw({ uid, amount, openid, wxBillNo, source = 'user' }) {
    const [result] = await pool.execute(
        `INSERT INTO adp_withdraw (uid, amount, status, openid, wx_bill_no, source)
         VALUES (?, ?, 0, ?, ?, ?)`,
        [uid, amount, openid, wxBillNo, source]
    );
    return { id: result.insertId, uid, amount, status: 0, wxBillNo };
}

/** 查提现单 */
async function findWithdrawById(id) {
    const [rows] = await pool.execute('SELECT * FROM adp_withdraw WHERE id = ?', [id]);
    return rows[0] || null;
}

async function findWithdrawByBillNo(wxBillNo) {
    const [rows] = await pool.execute('SELECT * FROM adp_withdraw WHERE wx_bill_no = ?', [wxBillNo]);
    return rows[0] || null;
}

/** 更新提现单状态 */
async function updateWithdrawStatus(id, { status, failReason = null, finishTime = null }) {
    const [result] = await pool.execute(
        `UPDATE adp_withdraw SET status = ?, fail_reason = ?, finish_time = COALESCE(?, finish_time) WHERE id = ?`,
        [status, failReason, finishTime, id]
    );
    return result.affectedRows > 0;
}

/** 用户提现流水分页 */
async function listWithdrawsByUid(uid, offset, limit) {
    const [rows] = await pool.execute(
        `SELECT id, amount, status, openid, wx_bill_no, fail_reason, create_time, finish_time
         FROM adp_withdraw WHERE uid = ? ORDER BY id DESC LIMIT ? OFFSET ?`,
        [uid, String(limit), String(offset)]
    );
    return rows;
}

async function countWithdrawsByUid(uid) {
    const [rows] = await pool.execute('SELECT COUNT(*) AS total FROM adp_withdraw WHERE uid = ?', [uid]);
    return rows[0] ? rows[0].total : 0;
}

/** 当日已提现次数/金额（限额用，不含失败回滚单） */
async function todayWithdrawStats(uid) {
    const [rows] = await pool.execute(
        `SELECT COUNT(*) AS cnt, COALESCE(SUM(amount), 0) AS total
         FROM adp_withdraw
         WHERE uid = ? AND status IN (0, 1) AND create_time >= CURDATE()`,
        [uid]
    );
    return { count: rows[0] ? rows[0].cnt : 0, total: rows[0] ? rows[0].total : 0 };
}

/** 重试打款：重置失败单为处理中并换新批次号（仅 status=2 可重置） */
async function resetWithdrawForRetry(id, wxBillNo) {
    const [result] = await pool.execute(
        `UPDATE adp_withdraw SET status = 0, wx_bill_no = ?, fail_reason = NULL, finish_time = NULL
         WHERE id = ? AND status = 2`,
        [wxBillNo, id]
    );
    return result.affectedRows > 0;
}

/** 人工操作备注 */
async function updateWithdrawRemark(id, remark) {
    const [result] = await pool.execute('UPDATE adp_withdraw SET remark = ? WHERE id = ?', [remark, id]);
    return result.affectedRows > 0;
}

/** 后台提现单分页（可按状态/来源过滤；source: user/admin/null=全部） */
async function listWithdrawsForAdmin({ status = null, uid = null, source = null, offset, limit }) {
    const where = ['1=1'];
    const params = [];
    if (status !== null && status !== '') { where.push('status = ?'); params.push(Number(status)); }
    if (uid) { where.push('uid = ?'); params.push(Number(uid)); }
    if (source) { where.push('source = ?'); params.push(source); }
    const whereSql = where.join(' AND ');
    const [rows] = await pool.execute(
        `SELECT w.*, u.phone FROM adp_withdraw w
         LEFT JOIN adp_user u ON u.id = w.uid
         WHERE ${whereSql} ORDER BY w.id DESC LIMIT ? OFFSET ?`,
        [...params, String(limit), String(offset)]
    );
    const [countRows] = await pool.execute(
        `SELECT COUNT(*) AS total FROM adp_withdraw w WHERE ${whereSql}`,
        params
    );
    return { list: rows, total: countRows[0] ? countRows[0].total : 0 };
}

module.exports = {
    updateOrderRebate,
    findOrderRebate,
    ensureAccount,
    applyAccountDelta,
    findAccount,
    createFlow,
    listFlowsByUid,
    countFlowsByUid,
    listRebateOrdersByUid,
    // 提现（v1.20）
    applyFrozenDelta,
    createWithdraw,
    findWithdrawById,
    findWithdrawByBillNo,
    updateWithdrawStatus,
    listWithdrawsByUid,
    countWithdrawsByUid,
    todayWithdrawStats,
    listWithdrawsForAdmin,
    resetWithdrawForRetry,
    updateWithdrawRemark,
};
