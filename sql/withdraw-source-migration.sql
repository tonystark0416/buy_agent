-- ============================================================
-- v1.24 提现单来源字段：区分用户申请 / 后台人工转账
-- source: 'user'（默认，用户 C 端申请）/ 'admin'（后台人工发起）
-- 幂等：重复执行报 Duplicate column 可忽略
-- ============================================================
ALTER TABLE `adp_withdraw`
  ADD COLUMN `source` VARCHAR(10) NOT NULL DEFAULT 'user' COMMENT '来源：user=用户申请 / admin=后台人工转账' AFTER `remark`;

-- 索引：后台按来源筛选
ALTER TABLE `adp_withdraw`
  ADD INDEX `idx_source` (`source`);
