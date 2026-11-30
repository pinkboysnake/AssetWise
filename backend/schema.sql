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

-- 交易策略表（按 用户 + 标的 + 区间 + 策略名 唯一，覆盖式保存）
CREATE TABLE IF NOT EXISTS strategies (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT COMMENT '主键',
  username     VARCHAR(64)     NOT NULL DEFAULT 'admin' COMMENT '所属用户名',
  symbol       VARCHAR(16)     NOT NULL COMMENT '标的代码',
  period       VARCHAR(8)      NOT NULL COMMENT '统计区间（如 1y / 3y / 5y / 10y）',
  name         VARCHAR(64)     NOT NULL COMMENT '策略名称',
  description  VARCHAR(255)    NULL     COMMENT '策略说明',
  total_return DECIMAL(24,10)  NULL     COMMENT '策略收益率',
  profit       DECIMAL(24,10)  NULL     COMMENT '收益金额',
  latest_type  VARCHAR(16)     NULL     COMMENT '最新信号类型（buy / sell / hold / info）',
  latest_text  VARCHAR(255)    NULL     COMMENT '最新信号说明',
  buys         JSON            NOT NULL COMMENT '买入点 [{date, price}]',
  sells        JSON            NOT NULL COMMENT '卖出点 [{date, price}]',
  stats        JSON            NOT NULL COMMENT '统计指标 [{label, value}]',
  updated_at   DATETIME        NOT NULL DEFAULT CURRENT_TIMESTAMP
                               ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (id),
  UNIQUE KEY uk_user_strategy (username, symbol, period, name),
  KEY ix_strategies_username (username),
  KEY ix_strategies_symbol (symbol)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='交易策略表';

-- 月度账单表（按 用户 + 月份 唯一）
CREATE TABLE IF NOT EXISTS bills (
  username    VARCHAR(64)  NOT NULL DEFAULT 'admin' COMMENT '所属用户名',
  `month`     VARCHAR(7)   NOT NULL                 COMMENT '月份 YYYY-MM',
  `data`      JSON         NOT NULL                 COMMENT '解析后的账单 JSON',
  source_name VARCHAR(255) NULL                     COMMENT '原始文件名',
  updated_at  DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
                           ON UPDATE CURRENT_TIMESTAMP COMMENT '更新时间',
  PRIMARY KEY (username, `month`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='月度账单表';

-- 每日收支明细表（按 用户 + 日期 唯一）
CREATE TABLE IF NOT EXISTS bill_days (
  username VARCHAR(64)    NOT NULL DEFAULT 'admin' COMMENT '所属用户名',
  `day`    VARCHAR(10)    NOT NULL                 COMMENT '日期 YYYY-MM-DD',
  expense  DECIMAL(24,10) NOT NULL                 COMMENT '当日支出',
  income   DECIMAL(24,10) NOT NULL                 COMMENT '当日收入',
  PRIMARY KEY (username, `day`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci COMMENT='每日收支明细表';

-- 应用专用账号（与 .env DATABASE_URL 保持一致）
CREATE USER IF NOT EXISTS 'nas100'@'localhost' IDENTIFIED BY 'nas100';
CREATE USER IF NOT EXISTS 'nas100'@'%' IDENTIFIED BY 'nas100';
GRANT ALL PRIVILEGES ON AssetWise.* TO 'nas100'@'localhost';
GRANT ALL PRIVILEGES ON AssetWise.* TO 'nas100'@'%';
FLUSH PRIVILEGES;
