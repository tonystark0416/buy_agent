-- ============================================================
-- 唯品会返利功能迁移脚本（v1.19，2026-11-28）
-- 执行环境：cps 库（开发/服务器各执行一次）
-- 内容：① adp_order 加返利 3 字段 ② 3 张返利新表
--       ③ openid 归位：adp_user.openid → adp_user_auth(biz_code='wx_mini')
-- 幂等性：表用 IF NOT EXISTS、列先查后加场景见注释（重复执行安全）
-- ============================================================

-- ---------- ① adp_order 加返利字段 ----------
-- MySQL 8 可直接 IF NOT EXISTS；5.7 需手动判断，重复执行报 Duplicate column 可忽略
ALTER TABLE `adp_order`
  ADD COLUMN `rebate_rate` DECIMAL(5,4) DEFAULT NULL COMMENT '让利比例快照（入库时），返利金额 = commission × rebate_rate',
  ADD COLUMN `rebate_amount` INT DEFAULT NULL COMMENT '返利金额（分）',
  ADD COLUMN `rebate_status` TINYINT DEFAULT 0 COMMENT '返利状态：0无 1待结算 2已入账 3已冲回(退款)';

-- ---------- ② 返利账户（余额缓存，流水为准） ----------
CREATE TABLE IF NOT EXISTS `adp_rebate_account` (
  `uid` INT NOT NULL COMMENT '关联 adp_user.id',
  `balance` INT NOT NULL DEFAULT 0 COMMENT '可提现余额（分）',
  `pending` INT NOT NULL DEFAULT 0 COMMENT '待结算（分）',
  `frozen` INT NOT NULL DEFAULT 0 COMMENT '提现冻结中（分），P2 启用',
  `total_earned` INT NOT NULL DEFAULT 0 COMMENT '累计返利（分）',
  `total_withdrawn` INT NOT NULL DEFAULT 0 COMMENT '累计提现（分），P2 启用',
  `version` INT NOT NULL DEFAULT 0 COMMENT '乐观锁',
  `update_time` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`uid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='用户返利账户';

-- ---------- ③ 返利流水（账本，只增不改） ----------
CREATE TABLE IF NOT EXISTS `adp_rebate_flow` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `uid` INT NOT NULL COMMENT '关联 adp_user.id',
  `order_sn` VARCHAR(64) DEFAULT NULL COMMENT '关联订单号（type=1/2/3 时有）',
  `type` TINYINT NOT NULL COMMENT '1待结算 2返利入账 3退款冲回 4提现冻结 5提现成功回冲（P2 起用 4/5）',
  `amount` INT NOT NULL COMMENT '金额（分），负数=扣减',
  `balance_after` INT DEFAULT NULL COMMENT '变动后可提现余额（分），对账用',
  `pending_after` INT DEFAULT NULL COMMENT '变动后待结算（分），对账用',
  `remark` VARCHAR(128) DEFAULT NULL,
  `create_time` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_order_type` (`order_sn`, `type`),
  KEY `idx_uid_time` (`uid`, `create_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='返利流水（资金账本）';

-- ---------- ④ 提现单（P3 微信商家转账） ----------
CREATE TABLE IF NOT EXISTS `adp_withdraw` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `uid` INT NOT NULL COMMENT '关联 adp_user.id',
  `amount` INT NOT NULL COMMENT '提现金额（分）',
  `status` TINYINT NOT NULL DEFAULT 0 COMMENT '0处理中 1成功 2失败(已回滚余额)',
  `openid` VARCHAR(50) DEFAULT NULL COMMENT '打款收款人 openid 快照（从 adp_user_auth 取）',
  `wx_bill_no` VARCHAR(64) DEFAULT NULL COMMENT '微信商家转账单号（幂等键）',
  `fail_reason` VARCHAR(255) DEFAULT NULL,
  `create_time` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `finish_time` DATETIME DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_wx_bill_no` (`wx_bill_no`),
  KEY `idx_uid` (`uid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='提现单';

-- ---------- ⑤ openid 归位迁移 ----------
-- 将 adp_user.openid 历史数据迁入 adp_user_auth（biz_code='wx_mini'），按 openid 幂等
-- 代码侧（v1.19 起）绑定逻辑已改为写 auth 表，adp_user.openid 停止读写
INSERT INTO `adp_user_auth` (`user_id`, `biz_code`, `openid`)
SELECT `id`, 'wx_mini', `openid` FROM `adp_user`
WHERE `openid` IS NOT NULL AND `openid` <> ''
ON DUPLICATE KEY UPDATE `user_id` = VALUES(`user_id`);

-- 校验（执行后手动确认行数一致）：
-- SELECT COUNT(*) FROM adp_user WHERE openid IS NOT NULL AND openid <> '';
-- SELECT COUNT(*) FROM adp_user_auth WHERE biz_code = 'wx_mini';
