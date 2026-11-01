"""立即把 MySQL 全量备份到 backend/AssetWise.db：python backup_db.py"""
import asyncio

from app.database import backup_to_sqlite, close_db, init_db


async def main() -> None:
    await init_db()
    try:
        counts = await backup_to_sqlite()
    finally:
        await close_db()
    print(counts or "主库不是 MySQL，无需备份")


if __name__ == "__main__":
    asyncio.run(main())
