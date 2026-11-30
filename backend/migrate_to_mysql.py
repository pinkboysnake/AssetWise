"""一次性迁移脚本：将 SQLite (AssetWise.db) 存量数据迁移到 MySQL

用法（在 backend 目录下执行）:
    venv\\Scripts\\python.exe migrate_to_mysql.py

前提:
    1. MySQL 已启动，backend/.env 的 DATABASE_URL 指向 MySQL
    2. 已执行 schema.sql 建表（或由 init_db 自动建表）
"""
import asyncio
import json
import logging
import sqlite3
from datetime import datetime

from sqlalchemy import text

from app import database
from app.database import (
    close_db,
    init_db,
    save_bill,
    save_bill_days,
    save_strategies,
    upsert_rows,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("migrate")

SQLITE_PATH = "AssetWise.db"


def _table_exists(conn: sqlite3.Connection, name: str) -> bool:
    row = conn.execute(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)
    ).fetchone()
    return row is not None


def _has_column(conn: sqlite3.Connection, table: str, column: str) -> bool:
    return any(r[1] == column for r in conn.execute(f"PRAGMA table_info([{table}])"))


async def migrate_users(rows):
    """迁移用户（保留原密码哈希，存在则跳过）"""
    migrated = 0
    async with database.Session() as session:
        for row in rows:
            exists = await session.execute(
                text("SELECT 1 FROM users WHERE username = :u"), {"u": row["username"]}
            )
            if exists.scalar():
                continue
            await session.execute(
                text(
                    "INSERT INTO users (username, password_hash, created_at) "
                    "VALUES (:username, :password_hash, :created_at)"
                ),
                {
                    "username": row["username"],
                    "password_hash": row["password_hash"],
                    "created_at": row["created_at"] or datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                },
            )
            migrated += 1
        await session.commit()
    return migrated


async def main():
    ok = await init_db()
    if not ok or database.dialect != "mysql":
        logger.error("MySQL 连接失败（当前方言: %s），请检查 .env 与 MySQL 服务", database.dialect)
        return
    logger.info("MySQL 已连接，开始迁移 SQLite → MySQL ...")

    conn = sqlite3.connect(f"file:{SQLITE_PATH}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row

    default_owner = "admin"
    if _table_exists(conn, "users"):
        users = conn.execute("SELECT username, password_hash, created_at FROM users ORDER BY id").fetchall()
        if users:
            default_owner = users[0]["username"]
        count = await migrate_users(users)
        logger.info("用户: 迁移 %d 条（跳过 %d 条已存在）", count, len(users) - count)

    if _table_exists(conn, "daily_ohlcv"):
        ohlcv = conn.execute(
            "SELECT symbol, date, open, high, low, close, volume "
            "FROM daily_ohlcv ORDER BY symbol, date"
        ).fetchall()
        per_symbol: dict[str, list[dict]] = {}
        for row in ohlcv:
            per_symbol.setdefault(row["symbol"], []).append(dict(row))
        for symbol, rows in per_symbol.items():
            await upsert_rows(symbol, rows)
            logger.info("行情 %s: %d 行", symbol, len(rows))

    if _table_exists(conn, "bills"):
        has_user = _has_column(conn, "bills", "username")
        cols = "username, month, data, source_name" if has_user else "month, data, source_name"
        bills = conn.execute(f"SELECT {cols} FROM bills").fetchall()
        for row in bills:
            owner = row["username"] if has_user else default_owner
            data = json.loads(row["data"]) if isinstance(row["data"], str) else row["data"]
            await save_bill(owner, row["month"], data, row["source_name"])
        logger.info("月度账单: %d 条", len(bills))

    if _table_exists(conn, "bill_days"):
        has_user = _has_column(conn, "bill_days", "username")
        cols = "username, day, expense, income" if has_user else "day, expense, income"
        day_rows = conn.execute(f"SELECT {cols} FROM bill_days ORDER BY day").fetchall()
        grouped_days: dict[str, list[dict]] = {}
        for row in day_rows:
            owner = row["username"] if has_user else default_owner
            grouped_days.setdefault(owner, []).append(
                {"day": row["day"], "expense": float(row["expense"]), "income": float(row["income"])}
            )
        for owner, items in grouped_days.items():
            await save_bill_days(owner, items)
        logger.info("每日账单明细: %d 条", len(day_rows))

    if _table_exists(conn, "strategies"):
        has_user = _has_column(conn, "strategies", "username")
        user_col = "username, " if has_user else ""
        strat_rows = conn.execute(
            f"SELECT {user_col}symbol, period, name, description, total_return, "
            "profit, latest_type, latest_text, buys, sells, stats FROM strategies"
        ).fetchall()
        grouped_strats: dict[tuple[str, str, str], list[dict]] = {}
        for row in strat_rows:
            owner = row["username"] if has_user else default_owner
            item = dict(row)
            for key in ("buys", "sells", "stats"):
                if isinstance(item[key], str):
                    item[key] = json.loads(item[key])
            grouped_strats.setdefault((owner, row["symbol"], row["period"]), []).append(item)
        for (owner, symbol, period), items in grouped_strats.items():
            await save_strategies(owner, symbol, period, items)
        logger.info("策略存档: %d 条", len(strat_rows))

    conn.close()
    await close_db()
    logger.info("迁移完成 ✔")


if __name__ == "__main__":
    asyncio.run(main())
