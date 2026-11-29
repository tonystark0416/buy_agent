/**
 * 用户授权表模型（adp_user_auth）
 *
 * v1.19 起 openid 归位：授权凭证统一存本表（biz_code 区分渠道），
 * adp_user.openid 停止读写（历史列仅保留，迁移见 sql/rebate-migration.sql ⑤）。
 *
 * biz_code 约定：
 *   wx_mini = 值物微信小程序
 *   wx_app  = App 微信登录（开放平台移动应用，预留）
 *   pp      = 庞派租车小程序（历史数据）
 */

const pool = require('../utils/database.js');

const BIZ_WX_MINI = 'wx_mini';

/**
 * 绑定/更新授权（按 biz_code + openid 幂等 upsert）
 * @param {Object} opts
 * @param {number} opts.userId   - adp_user.id
 * @param {string} opts.openid
 * @param {string} [opts.bizCode] - 默认 wx_mini
 * @param {string} [opts.appId]
 * @param {string} [opts.unionid]
 */
async function upsertAuth({ userId, openid, bizCode = BIZ_WX_MINI, appId = null, unionid = null }) {
    const sql = `INSERT INTO adp_user_auth (user_id, biz_code, app_id, openid, unionid)
                 VALUES (?, ?, ?, ?, ?)
                 ON DUPLICATE KEY UPDATE user_id = VALUES(user_id),
                                         app_id = VALUES(app_id),
                                         unionid = COALESCE(VALUES(unionid), unionid)`;
    const [result] = await pool.execute(sql, [userId, bizCode, appId, openid, unionid]);
    return result;
}

/**
 * 按 openid 查授权记录（登录识别用户用）
 */
async function findByOpenid(openid, bizCode = BIZ_WX_MINI) {
    const [rows] = await pool.execute(
        'SELECT * FROM adp_user_auth WHERE openid = ? AND biz_code = ? LIMIT 1',
        [openid, bizCode]
    );
    return rows[0] || null;
}

/**
 * 查用户某渠道 openid（微信打款等场景）
 * @returns {Promise<string|null>}
 */
async function getOpenidByUser(userId, bizCode = BIZ_WX_MINI) {
    const [rows] = await pool.execute(
        'SELECT openid FROM adp_user_auth WHERE user_id = ? AND biz_code = ? LIMIT 1',
        [userId, bizCode]
    );
    return rows[0] ? rows[0].openid : null;
}

module.exports = {
    BIZ_WX_MINI,
    upsertAuth,
    findByOpenid,
    getOpenidByUser,
};
