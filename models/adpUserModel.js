/**
 * @author: liuweizhao
 * @date: 2025-12-10 15:12:00
 * @last author: liuweizhao
 * @last date: 2025-12-10 15:12:00 
 */

// models/User.js

const pool = require('../utils/database.js');

async function findByPhone(phone) {
    // console.log(phone);
    const [rows] = await pool.execute('SELECT * FROM adp_user WHERE phone = ?', [phone]);
    return rows[0] || null;
}

async function findByOpenid(openid) {
    // v1.19 起 openid 归位 adp_user_auth（biz_code='wx_mini'），JOIN 返回用户主档（openid 取自 auth）
    const [rows] = await pool.execute(
        `SELECT u.id, u.phone, u.password, u.nickname, u.avatar, a.openid FROM adp_user u
         INNER JOIN adp_user_auth a ON a.user_id = u.id
         WHERE a.openid = ? AND a.biz_code = 'wx_mini'
         LIMIT 1`,
        [openid]
    );
    return rows[0] || null;
}

async function updateUserInfo(user,openid) {
    // v1.19 起 openid 停止写入 adp_user（归位 auth 表，见 services/adpUserService.loginByCode）
    const sql = 'UPDATE adp_user SET phone = ? WHERE id = ?';
    const [result] = await pool.execute(sql, [user.phone, user.id]);
    return result;
}


async function createUser(phone, password =null, openid = null) {
    // v1.19 起 openid 不再写入 adp_user（授权凭证统一存 adp_user_auth）
    const [result] = await pool.execute('INSERT INTO adp_user (phone, password) VALUES (?, ?)', [phone, password]);
    return { id: result.insertId, phone};
}



module.exports = {
    findByPhone,
    createUser,
    findByOpenid,
    updateUserInfo
};