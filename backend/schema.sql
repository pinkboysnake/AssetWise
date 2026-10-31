-- AssetWise MySQL 表结构
-- 用法: mysql -u root -p < schema.sql
-- 字符集: utf8mb4，存储引擎: InnoDB

CREATE DATABASE IF NOT EXISTS AssetWise
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE AssetWise;

-- 用户表（登录认证）
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
  username      VARCHAR(64)     NOT NULL                COMMENT '用户名（唯一）',
  password_hash VARCHAR(255)    NOT NULL                COMMENT 'PBKDF2-SHA256 密码哈希（salt$digest）',
  created_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '创建时间',
  updated_at    DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP
                                ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (id),
  UNIQUE KEY uk_users_username (username)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='系统用户表';

-- 日线行情表（NAS100 指数 + 成份股 + 加密货币）
CREATE TABLE IF NOT EXISTS daily_ohlcv (
  symbol VARCHAR(16)      NOT NULL COMMENT '标的代码（如 AAPL / ^NDX / BTC-USD）',
  `date` DATE             NOT NULL COMMENT '交易日（美东时间）',
  `open` DECIMAL(24,10)   NOT NULL COMMENT '开盘价',
  `high` DECIMAL(24,10)   NOT NULL COMMENT '最高价',
  `low`  DECIMAL(24,10)   NOT NULL COMMENT '最低价',
  `close` DECIMAL(24,10)  NOT NULL COMMENT '收盘价',
  volume BIGINT UNSIGNED  NOT NULL COMMENT '成交量',
  PRIMARY KEY (symbol, `date`),
  KEY idx_ohlcv_date (`date`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='日线行情表';

-- 持仓表（数量 / 加仓金额，覆盖式保存）
CREATE TABLE IF NOT EXISTS holdings (
  symbol     VARCHAR(16)    NOT NULL COMMENT '标的代码',
  quantity   DECIMAL(24,10) NULL     COMMENT '持仓数量',
  addition   DECIMAL(24,10) NULL     COMMENT '加仓金额',
  updated_at DATETIME       NOT NULL DEFAULT CURRENT_TIMESTAMP
                            ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (symbol)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='持仓表';

-- 交易策略表（按 标的 + 区间 + 策略名 唯一，覆盖式保存）
CREATE TABLE IF NOT EXISTS strategies (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
  symbol       VARCHAR(16)     NOT NULL COMMENT '标的代码',
  period       VARCHAR(8)      NOT NULL COMMENT '统计区间（如 1y / 3y / 5y / 10y）',
  name         VARCHAR(64)     NOT NULL COMMENT '策略名称',
  description VARCHAR(255)     NULL     COMMENT '策略说明',
  total_return DECIMAL(24,10)  NULL     COMMENT '策略收益率',
  profit       DECIMAL(24,10)  NULL     COMMENT '收益金额',
  latest_type  VARCHAR(16)     NULL     COMMENT '最新信号类型（buy / sell / hold）',
  latest_text  VARCHAR(255)    NULL     COMMENT '最新信号说明',
  buys         JSON            NOT NULL COMMENT '买入点 [{date, price}]',
  sells        JSON            NOT NULL COMMENT '卖出点 [{date, price}]',
  stats        JSON            NOT NULL COMMENT '统计指标 [{label, value}]',
  updated_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP
                               ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (id),
  UNIQUE KEY uk_strategy (symbol, period, name),
  KEY ix_strategies_symbol (symbol)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='交易策略表';

-- 应用专用账号（与 .env DATABASE_URL 保持一致）
CREATE USER IF NOT EXISTS 'nas100'@'localhost' IDENTIFIED BY 'nas100';
CREATE USER IF NOT EXISTS 'nas100'@'%' IDENTIFIED BY 'nas100';
GRANT ALL PRIVILEGES ON AssetWise.* TO 'nas100'@'localhost';
GRANT ALL PRIVILEGES ON AssetWise.* TO 'nas100'@'%';
FLUSH PRIVILEGES;
