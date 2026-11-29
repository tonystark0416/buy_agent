/**
 * 微信支付 V3 商家转账到零钱（v1.20 P3）
 *
 * 依赖 .env：
 *   WXPAY_MCHID / WXPAY_APPID / WXPAY_SERIAL_NO / WXPAY_APIV3_KEY / WXPAY_PRIVATE_KEY_PATH
 *
 * 接口：
 *   发起转账  POST /v3/transfer/batches
 *   查询批次  GET  /v3/transfer/batches/out-batch-no/{out_batch_no}?need_query_detail=true&detail_status=all
 *
 * 安全设计：
 *   - 请求签名 RSA-SHA256（商户私钥），Authorization 标准拼接
 *   - 响应为 APIv3 密钥 AES-256-GCM 加密资源，decryptResource 解密
 *   - out_batch_no 幂等：同一单号重复发起微信返回已有批次，不会重复打款
 *
 * 注意：未配置 WXPAY_MCHID 时 enabled=false，上层不得调用；
 *       若商户后台开通的是「商家转账（升级版）」，接口路径需按官方文档替换（结构不变）。
 */

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const config = require('../config/config.js');

const HOST = 'api.mch.weixin.qq.com';

let privateKeyCache = null;

function enabled() {
    return !!config.wxpay.enabled;
}

/** 加载商户私钥（进程内缓存） */
function getPrivateKey() {
    if (privateKeyCache) return privateKeyCache;
    const path = config.wxpay.privateKeyPath;
    if (!path || !fs.existsSync(path)) {
        throw new Error(`微信支付私钥文件不存在: ${path || '未配置 WXPAY_PRIVATE_KEY_PATH'}`);
    }
    privateKeyCache = fs.readFileSync(path, 'utf8');
    return privateKeyCache;
}

/**
 * 生成 V3 请求签名 Authorization 头
 * 签名串：HTTP方法\nURL路径\n时间戳\n随机串\n请求体\n
 */
function buildAuthorization(method, urlPath, body = '') {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const nonce = crypto.randomBytes(16).toString('hex');
    const message = `${method}\n${urlPath}\n${timestamp}\n${nonce}\n${body}\n`;
    const signature = crypto
        .createSign('RSA-SHA256')
        .update(message)
        .sign(getPrivateKey(), 'base64');
    return {
        Authorization:
            `WECHATPAY2-SHA256-RSA2048 mchid="${config.wxpay.mchid}",` +
            `nonce_str="${nonce}",signature="${signature}",` +
            `timestamp="${timestamp}",serial_no="${config.wxpay.serialNo}"`,
    };
}

/** HTTPS 请求（JSON 收发） */
function request(method, urlPath, bodyObj = null) {
    const body = bodyObj ? JSON.stringify(bodyObj) : '';
    const headers = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'User-Agent': 'zhiwu-rebate/1.0',
        ...buildAuthorization(method, urlPath, body),
    };
    if (body) headers['Content-Length'] = Buffer.byteLength(body);

    return new Promise((resolve, reject) => {
        const req = https.request(
            { host: HOST, path: urlPath, method, headers, timeout: 15000 },
            (res) => {
                let data = '';
                res.on('data', (c) => (data += c));
                res.on('end', () => {
                    const okRange = res.statusCode >= 200 && res.statusCode < 300;
                    let parsed = null;
                    try { parsed = data ? JSON.parse(data) : null; } catch (e) { /* 保留原文 */ }
                    if (!okRange) {
                        const err = new Error(
                            `微信支付接口错误 HTTP ${res.statusCode}: ` +
                            (parsed && parsed.message ? parsed.message : data)
                        );
                        err.code = parsed && parsed.code;
                        err.httpStatus = res.statusCode;
                        err.response = parsed;
                        return reject(err);
                    }
                    resolve(parsed || {});
                });
            }
        );
        req.on('error', reject);
        req.on('timeout', () => req.destroy(new Error('微信支付接口请求超时')));
        if (body) req.write(body);
        req.end();
    });
}

/** 解密 APIv3 加密资源（AES-256-GCM） */
function decryptResource(resource) {
    const { ciphertext, nonce, associated_data: aad } = resource;
    const buf = Buffer.from(ciphertext, 'base64');
    const authTag = buf.subarray(buf.length - 16);
    const data = buf.subarray(0, buf.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(config.wxpay.apiv3Key, 'utf8'), Buffer.from(nonce, 'utf8'));
    decipher.setAuthTag(authTag);
    if (aad) decipher.setAAD(Buffer.from(aad, 'utf8'));
    const decoded = Buffer.concat([decipher.update(data), decipher.final()]);
    return JSON.parse(decoded.toString('utf8'));
}

/**
 * 发起商家转账（单笔一批）
 * @param {Object} p
 * @param {string} p.outBatchNo   - 商户批次单号（幂等键，如 WD20261128xxxx）
 * @param {string} p.outDetailNo  - 商户明细单号（与批次单号同值即可，单笔一批）
 * @param {string} p.openid       - 收款用户 openid（小程序 AppID 下）
 * @param {number} p.amountFen    - 转账金额（分），≥1
 * @param {string} [p.remark]     - 转账备注（用户可见）
 * @returns {Promise<{batchId?:string, raw:object}>} 接受理即视为已受理（状态以查询为准）
 */
async function initiateTransfer(p) {
    if (!enabled()) throw new Error('微信打款通道未开通（未配置 WXPAY_MCHID）');
    // 按 mode 分发：new=新版商家转账（transfer-bills）/ legacy=旧版转账到零钱（batches）
    return config.wxpay.transferMode === 'legacy' ? initiateLegacy(p) : initiateNew(p);
}

/**
 * 新版「商家转账」发起（/v3/fund-app/mch-transfer/transfer-bills，用户确认收款模式）
 * 受理成功返回 state=WAIT_USER_CONFIRM，用户在微信服务通知里确认收款，24h 不确认自动退回
 */
async function initiateNew({ outBatchNo, openid, amountFen, remark = '返利提现' }) {
    const body = {
        appid: config.wxpay.appid,
        out_bill_no: outBatchNo,
        openid,
        transfer_scene_id: config.wxpay.sceneId,
        transfer_amount: amountFen,
        transfer_remark: remark,
        // 现金营销场景（1000）要求固定两条报备明细（官方文档 4013774588），缺一条会报
        // 「未传入完整且对应的转账场景报备信息」；info_type 为固定值不可改
        transfer_scene_report_infos: [
            { info_type: '活动名称', info_content: config.wxpay.sceneInfoContent },
            { info_type: '奖励说明', info_content: config.wxpay.sceneInfoContent2 },
        ],
    };
    // 收款感知：仅支持「现金奖励」/「活动奖励」，不传默认「活动奖励」
    if (config.wxpay.recvPerception) body.user_recv_perception = config.wxpay.recvPerception;
    const raw = await request('POST', '/v3/fund-app/mch-transfer/transfer-bills', body);
    return { billNo: raw && raw.transfer_bill_no, state: raw && raw.state, raw };
}

/** 旧版商家转账到零钱发起（/v3/transfer/batches，仅 2025-01-15 前老权限商户可用） */
async function initiateLegacy({ outBatchNo, outDetailNo, openid, amountFen, remark = '返利提现' }) {
    const body = {
        appid: config.wxpay.appid,
        out_batch_no: outBatchNo,
        batch_name: config.wxpay.batchName,
        batch_remark: remark,
        total_amount: amountFen,
        total_num: 1,
        transfer_detail_list: [
            {
                out_detail_no: outDetailNo,
                transfer_amount: amountFen,
                transfer_remark: remark,
                openid,
            },
        ],
    };

    const raw = await request('POST', '/v3/transfer/batches', body);
    return { batchId: raw && raw.batch_id, raw };
}

/**
 * 查询转账状态（按 mode 分发；返回结构统一兼容上层 refreshWithdraw 判断）
 * @returns {Promise<{batchStatus:string, detailStatus:string, raw:object}>}
 *   new 版映射：detailStatus=单据 state（WAIT_USER_CONFIRM/SUCCESS/FAIL/CANCELLED/…），batchStatus=null
 *   legacy 版：batchStatus: ACCEPTED/PROCESSING/FINISHED/CLOSED
 *             detailStatus: INIT/…/SUCCESS/FAIL/CLOSED
 */
async function queryBatch(outBillNo) {
    if (!enabled()) throw new Error('微信打款通道未开通（未配置 WXPAY_MCHID）');
    return config.wxpay.transferMode === 'legacy' ? queryLegacy(outBillNo) : queryNew(outBillNo);
}

/** 新版查单：GET /v3/fund-app/mch-transfer/transfer-bills/out-bill-no/{no} */
async function queryNew(outBillNo) {
    const raw = await request(
        'GET',
        '/v3/fund-app/mch-transfer/transfer-bills/out-bill-no/' + encodeURIComponent(outBillNo)
    );
    const state = raw && raw.state;
    // 映射到上层判断约定：终态成功=SUCCESS；终态失败=FAIL/CLOSED；其余视为处理中
    const detailStatus = state === 'CANCELLED' ? 'FAIL' : state;
    return { batchStatus: null, detailStatus, raw };
}

/** 旧版查批次 */
async function queryLegacy(outBatchNo) {
    const urlPath =
        `/v3/transfer/batches/out-batch-no/${encodeURIComponent(outBatchNo)}` +
        `?need_query_detail=true&detail_status=ALL`;
    const raw = await request('GET', urlPath);
    let batchStatus = raw && raw.batch_status;
    let detailStatus = null;
    // 响应可能是加密资源（decrypt_params）或明文（取决于账户配置），两种都处理
    if ((!batchStatus || !raw.detail_list) && raw && raw.decrypt_params) {
        const decoded = decryptResource(raw.decrypt_params);
        batchStatus = decoded.batch_status || batchStatus;
        if (decoded.detail_list && decoded.detail_list.length) {
            detailStatus = decoded.detail_list[0].detail_status;
        }
        return { batchStatus, detailStatus, raw: decoded };
    }
    if (raw && raw.detail_list && raw.detail_list.length) {
        detailStatus = raw.detail_list[0].detail_status;
    }
    return { batchStatus, detailStatus, raw };
}

module.exports = { enabled, initiateTransfer, queryBatch, decryptResource };
