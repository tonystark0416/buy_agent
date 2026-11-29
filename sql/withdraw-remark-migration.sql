-- ============================================================
-- v1.22 人工打款功能迁移：提现单加人工操作备注字段
-- 幂等：重复执行报 Duplicate column 可忽略（或先查 information_schema）
-- 执行环境：cps 库（开发/服务器各执行一次）
-- ============================================================
ALTER TABLE `adp_withdraw`
  ADD COLUMN `remark` VARCHAR(255) DEFAULT NULL COMMENT '人工操作备注（重试/人工核销/人工退回，含操作人）' AFTER `fail_reason`;

-- 校验：
-- SHOW COLUMNS FROM adp_withdraw LIKE 'remark';
