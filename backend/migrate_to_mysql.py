"""一次性迁移脚本：将 SQLite (AssetWise.db) 存量数据迁移到 MySQL

用法（在 backend 目录下执行）:
    venv\\Scripts\\python.exe migrate_to_mysql.py

前提:
    1. MySQL 已启动，backend/.env 的 DATABASE_URL 指向 MySQL
    2. 已执行 schema.sql 建表（含 users/holdings/daily_ohlcv）
"""
import asyncio
import logging
import sqlite3
from datetime import datetime

from sqlalchemy import text

from app import database
from app.database import init_db, save_holdings, upsert_rows

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("migrate")

SQLITE_PATH = "AssetWise.db"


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

    ohlcv = conn.execute(
        "SELECT symbol, date, open, high, low, close, volume "
        "FROM daily_ohlcv ORDER BY symbol, date"
    ).fetchall()
    per_symbol = {}
    for row in ohlcv:
        per_symbol.setdefault(row["symbol"], []).append(dict(row))
    for symbol, rows in per_symbol.items():
        await upsert_rows(symbol, rows)
        logger.info("行情 %s: %d 行", symbol, len(rows))

    holdings = conn.execute("SELECT symbol, quantity, addition FROM holdings").fetchall()
    quantities = {r["symbol"]: r["quantity"] for r in holdings if r["quantity"] is not None}
    additions = {r["symbol"]: r["addition"] for r in holdings if r["addition"] is not None}
    if holdings:
        await save_holdings(quantities, additions)
        logger.info("持仓: %d 条", len(holdings))

    users = conn.execute("SELECT username, password_hash, created_at FROM users").fetchall()
    count = await migrate_users(users)
    logger.info("用户: 迁移 %d 条（跳过 %d 条已存在）", count, len(users) - count)

    conn.close()
    from app.database import close_db

    await close_db()
    logger.info("迁移完成 ✔")


if __name__ == "__main__":
    asyncio.run(main())
