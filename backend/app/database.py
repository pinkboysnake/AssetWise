import logging

from sqlalchemy import BigInteger, Date, Float, String, UniqueConstraint, text
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.config import settings

logger = logging.getLogger(__name__)

engine = None
Session = None
dialect = "sqlite"


class Base(DeclarativeBase):
    pass


class DailyOHLC(Base):
    __tablename__ = "daily_ohlcv"
    __table_args__ = (UniqueConstraint("symbol", "date", name="uq_symbol_date"),)

    symbol: Mapped[str] = mapped_column(String(16), primary_key=True)
    date: Mapped[str] = mapped_column(String(10), primary_key=True)
    open: Mapped[float] = mapped_column(Float)
    high: Mapped[float] = mapped_column(Float)
    low: Mapped[float] = mapped_column(Float)
    close: Mapped[float] = mapped_column(Float)
    volume: Mapped[int] = mapped_column(BigInteger)


class Holding(Base):
    __tablename__ = "holdings"

    symbol: Mapped[str] = mapped_column(String(16), primary_key=True)
    quantity: Mapped[float | None] = mapped_column(Float, nullable=True)
    addition: Mapped[float | None] = mapped_column(Float, nullable=True)


async def init_db():
    global engine, Session, dialect
    url = settings.database_url
    engine = create_async_engine(url, pool_pre_ping=True, pool_size=5, max_overflow=10)
    dialect = engine.dialect.name
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.execute(text("SELECT 1"))
        logger.info("数据库已连接: %s", url.split("@")[-1] if "@" in url else url)
        Session = async_sessionmaker(engine, expire_on_commit=False)
        return True
    except Exception as exc:
        logger.warning("数据库 %s 连接失败(%s)，回退到 SQLite", url, exc)
        await engine.dispose()
        engine = create_async_engine("sqlite+aiosqlite:///./nas100.db")
        dialect = engine.dialect.name
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
        Session = async_sessionmaker(engine, expire_on_commit=False)
        return False


async def close_db():
    if engine:
        await engine.dispose()


def rows_to_dict(rows) -> list[dict]:
    return [
        {
            "date": row["date"],
            "open": row["open"],
            "high": row["high"],
            "low": row["low"],
            "close": row["close"],
            "volume": row["volume"],
        }
        for row in rows
    ]


async def load_rows(symbol: str, start: str | None = None, limit: int | None = None):
    """从数据库读取行情，按日期升序返回"""
    async with Session() as session:
        result = await session.execute(
            text(
                "SELECT date, open, high, low, close, volume FROM daily_ohlcv "
                "WHERE symbol = :symbol AND (:start IS NULL OR date >= :start) "
                "ORDER BY date ASC"
                + (" LIMIT :limit" if limit else "")
            ),
            {"symbol": symbol, "start": start, "limit": limit},
        )
        return rows_to_dict(result.mappings().all())


async def load_latest(symbol: str, count: int = 10):
    async with Session() as session:
        result = await session.execute(
            text(
                "SELECT date, open, high, low, close, volume FROM daily_ohlcv "
                "WHERE symbol = :symbol ORDER BY date DESC LIMIT :count"
            ),
            {"symbol": symbol, "count": count},
        )
        rows = rows_to_dict(result.mappings().all())
        return list(reversed(rows))


async def upsert_rows(symbol: str, rows: list[dict]):
    """写入/更新行情数据"""
    if not rows:
        return
    async with Session() as session:
        if dialect == "mysql":
            stmt = text(
                "INSERT INTO daily_ohlcv (symbol, date, open, high, low, close, volume) "
                "VALUES (:symbol, :date, :open, :high, :low, :close, :volume) "
                "ON DUPLICATE KEY UPDATE open=VALUES(open), high=VALUES(high), "
                "low=VALUES(low), close=VALUES(close), volume=VALUES(volume)"
            )
        else:
            stmt = text(
                "INSERT INTO daily_ohlcv (symbol, date, open, high, low, close, volume) "
                "VALUES (:symbol, :date, :open, :high, :low, :close, :volume) "
                "ON CONFLICT(symbol, date) DO UPDATE SET open=excluded.open, "
                "high=excluded.high, low=excluded.low, close=excluded.close, "
                "volume=excluded.volume"
            )
        for row in rows:
            await session.execute(stmt, {"symbol": symbol, **row})
        await session.commit()


async def load_holdings():
    """读取持仓数据，返回 (数量字典, 加仓金额字典)"""
    async with Session() as session:
        result = await session.execute(
            text("SELECT symbol, quantity, addition FROM holdings ORDER BY symbol")
        )
        quantities = {}
        additions = {}
        for row in result.mappings().all():
            if row["quantity"] is not None:
                quantities[row["symbol"]] = row["quantity"]
            if row["addition"] is not None:
                additions[row["symbol"]] = row["addition"]
        return quantities, additions


async def save_holdings(quantities: dict, additions: dict):
    """覆盖式保存持仓数据"""
    symbols = sorted(set(quantities) | set(additions))
    async with Session() as session:
        await session.execute(text("DELETE FROM holdings"))
        for symbol in symbols:
            await session.execute(
                text(
                    "INSERT INTO holdings (symbol, quantity, addition) "
                    "VALUES (:symbol, :quantity, :addition)"
                ),
                {
                    "symbol": symbol,
                    "quantity": quantities.get(symbol),
                    "addition": additions.get(symbol),
                },
            )
        await session.commit()
