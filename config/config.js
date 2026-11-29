const config = {
    db: {
        host: process.env.DB_HOST || 'localhost',
        port: Number(process.env.DB_PORT || 3306),
        user: requireEnv('DB_USER'),
        password: requireEnv('DB_PASSWORD'),
        database: requireEnv('DB_NAME'),
    },
    // C 端用户 JWT（2026-11-15 起强制走环境变量，不再允许硬编码，缺省即拒绝启动）
    jwt: {
        secret: requireEnv('JWT_SECRET'),
        expiresIn: process.env.JWT_EXPIRES_IN || '1h',
    },
    // 短信服务（可选：手机验证码登录通道，为 iOS/Android App 预留）
    // 未配置 provider 时验证码仅打印服务端日志并透出 devCode 供联调，生产必须接入
    sms: {
        provider: process.env.SMS_PROVIDER || '',       // 预留：aliyun / tencent 等
        accessKey: process.env.SMS_ACCESS_KEY || '',
        accessSecret: process.env.SMS_ACCESS_SECRET || '',
        signName: process.env.SMS_SIGN_NAME || '',      // 短信签名
        templateCode: process.env.SMS_TEMPLATE_CODE || '', // 模板 ID
    },
    // 唯品会返利（2026-11-28 起）：平台佣金按比例让利给消费者
    // 让利比例在订单入库时快照到 adp_order.rebate_rate，改配置不影响历史订单
    rebate: {
        rate: Number(process.env.REBATE_RATE || 0.5),               // 让利比例（0~1），返利金额 = 平台佣金 × rate
        minWithdrawAmount: Number(process.env.REBATE_MIN_WITHDRAW || 100), // 最低提现额（分）
        dailyWithdrawCount: Number(process.env.REBATE_DAILY_WITHDRAW_COUNT || 3), // 单用户日提现次数上限
        dailyWithdrawAmount: Number(process.env.REBATE_DAILY_WITHDRAW_AMOUNT || 50000), // 单用户日提现总额上限（分）
    },
    // 微信支付 V3（商家转账到零钱，P3 打款；密钥不入库，配 .env）
    wxpay: {
        mchid: process.env.WXPAY_MCHID || '',            // 商户号（10 位）
        appid: process.env.WXPAY_APPID || '',            // 与商户号绑定的小程序 AppID（收款 openid 所属）
        serialNo: process.env.WXPAY_SERIAL_NO || '',     // 商户 API 证书序列号
        apiv3Key: process.env.WXPAY_APIV3_KEY || '',     // APIv3 密钥（32 位，响应解密用）
        privateKeyPath: process.env.WXPAY_PRIVATE_KEY_PATH || '', // apiclient_key.pem 路径
        batchName: process.env.WXPAY_BATCH_NAME || '值物APP返利提现',   // 转账批次名（旧版 API 用）
        // 新版「商家转账」API（2025-01-15 后开通的商户号只能用新版，接口 /v3/fund-app/mch-transfer/transfer-bills）
        // new=新版（默认，用户确认收款模式：发起后用户在微信服务通知里确认，24h 不确认自动退回）
        // legacy=旧版商家转账到零钱（/v3/transfer/batches，免确认，仅老权限商户可用）
        transferMode: process.env.WXPAY_TRANSFER_MODE || 'new',
        sceneId: process.env.WXPAY_SCENE_ID || '1000',                  // 转账场景 ID（商户平台「商家转账-产品设置」获取，1000=现金营销）
        sceneInfoType: process.env.WXPAY_SCENE_INFO_TYPE || '活动名称',   // 场景报备信息类型一（现金营销固定「活动名称」）
        sceneInfoContent: process.env.WXPAY_SCENE_INFO_CONTENT || '值物APP用户奖励', // 报备信息内容一（活动名称）
        sceneInfoContent2: process.env.WXPAY_SCENE_INFO_CONTENT2 || '返利提现奖励发放', // 报备信息内容二（奖励说明，现金营销必填）
        recvPerception: process.env.WXPAY_RECV_PERCEPTION || '现金奖励', // 用户收款感知（现金奖励/活动奖励）
        enabled: !!process.env.WXPAY_MCHID,              // 未配置时提现接口返回「打款通道未开通」
    },
    vip_cps_key: {
        appKey: process.env.VIP_CPS_APPKEY,
        appSecret: process.env.VIP_CPS_APPSECRET,
    },
    jd_cps_key: {
        appKey: process.env.JD_CPS_APPKEY,
        appSecret: process.env.JD_CPS_APPSECRET,
    },
    pdd_cps_key: {
        client_id: process.env.PDD_CPS_CLIENT_ID,
        appSecret: process.env.PDD_CPS_APPSECRET,
    },
    wechat: {
        appId: process.env.WECHAT_APPID,
        appSecret: process.env.WECHAT_APPSECRET
    },
    meituan_cps_key: {
        appKey: process.env.MT_CPS_APPKEY,
        appSecret: process.env.MT_CPS_APPSECRET,
    },
    taobao_cps_key: {
        appKey: process.env.TB_CPS_APPKEY,
        appSecret: process.env.TB_CPS_APPSECRET,
    },
    // CPS 业务标识（2026-11-15 集中收敛：此前散落在各 service 里硬编码）
    // 支持环境变量覆盖，缺省回落到当前线上生效值，保证未更新 .env 的环境不受影响
    cps: {
        pddPid: process.env.PDD_PID || '43384525_317172887',              // 拼多多推广位 pid
        vipChanTag: process.env.VIP_CHAN_TAG || 'default_chanTag',        // 唯品会推广位 chanTag
        vipJxCode: process.env.VIP_JX_CODE || 'dz5d5n7i',                 // 唯品会组货码（首页 tab=1）
        vipMiniSourceId: process.env.VIP_MINI_SOURCE_ID || 'gh_8ed2afad9972', // 唯品会小程序 source_id（gh_ 前缀）
        vipMiniAppId: process.env.VIP_MINI_APP_ID || 'wxe9714e742209d35f',    // 唯品会小程序 appId
    },
}

/**
 * 必需环境变量读取：缺失即抛错（服务启动期 fail-fast，与 admin 模块 ADMIN_JWT_SECRET 同一标准）
 */
function requireEnv(name) {
    const value = process.env[name];
    if (value === undefined || value === '') {
        throw new Error(`[config] 缺少必需的环境变量 ${name}，请检查 .env 配置`);
    }
    return value;
}

module.exports = config;
