import json
import logging
from datetime import datetime

from sqlalchemy import (
    JSON,
    BigInteger,
    Date,
    DateTime,
    Numeric,
    String,
    UniqueConstraint,
    inspect,
    text,
)
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from app.config import settings

logger = logging.getLogger(__name__)

engine = None
Session = None
dialect = "sqlite"
mysql_engine = None
MysqlSession = None

# 价格 / 金额统一精度：DECIMAL(24,10)（支持 BTC 大额价格与 PEPE 等小数价格）
PRICE_DECIMAL = Numeric(24, 10, asdecimal=False)


def _now() -> str:
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


class Base(DeclarativeBase):
    pass


class DailyOHLC(Base):
    __tablename__ = "daily_ohlcv"
    __table_args__ = (UniqueConstraint("symbol", "date", name="uq_symbol_date"),)

    symbol: Mapped[str] = mapped_column(String(16), primary_key=True)
    date: Mapped[datetime] = mapped_column(Date, primary_key=True)
    open: Mapped[float] = mapped_column(PRICE_DECIMAL)
    high: Mapped[float] = mapped_column(PRICE_DECIMAL)
    low: Mapped[float] = mapped_column(PRICE_DECIMAL)
    close: Mapped[float] = mapped_column(PRICE_DECIMAL)
    volume: Mapped[int] = mapped_column(BigInteger)


class Holding(Base):
    __tablename__ = "holdings"

    symbol: Mapped[str] = mapped_column(String(16), primary_key=True)
    quantity: Mapped[float | None] = mapped_column(PRICE_DECIMAL, nullable=True)
    addition: Mapped[float | None] = mapped_column(PRICE_DECIMAL, nullable=True)
    # 自定义资产的计价币种（USD/CNY）；内置资产为空
    currency: Mapped[str | None] = mapped_column(String(8), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=text("CURRENT_TIMESTAMP")
    )


class Strategy(Base):
    __tablename__ = "strategies"
    __table_args__ = (
        UniqueConstraint("symbol", "period", "name", name="uk_strategy"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    symbol: Mapped[str] = mapped_column(String(16), index=True)
    period: Mapped[str] = mapped_column(String(8))
    name: Mapped[str] = mapped_column(String(64))
    description: Mapped[str | None] = mapped_column(String(255), nullable=True)
    total_return: Mapped[float | None] = mapped_column(PRICE_DECIMAL, nullable=True)
    profit: Mapped[float | None] = mapped_column(PRICE_DECIMAL, nullable=True)
    latest_type: Mapped[str | None] = mapped_column(String(16), nullable=True)
    latest_text: Mapped[str | None] = mapped_column(String(255), nullable=True)
    buys: Mapped[list] = mapped_column(JSON)
    sells: Mapped[list] = mapped_column(JSON)
    stats: Mapped[list] = mapped_column(JSON)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime,
        server_default=text("CURRENT_TIMESTAMP"),
        onupdate=text("CURRENT_TIMESTAMP"),
    )


class Bill(Base):
    __tablename__ = "bills"

    month: Mapped[str] = mapped_column(String(7), primary_key=True)
    data: Mapped[dict] = mapped_column(JSON)
    source_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime,
        server_default=text("CURRENT_TIMESTAMP"),
        onupdate=text("CURRENT_TIMESTAMP"),
    )


class BillDay(Base):
    """每日收支（来自 Excel【每日明细】导入）"""
    __tablename__ = "bill_days"

    day: Mapped[str] = mapped_column(String(10), primary_key=True)
    expense: Mapped[float] = mapped_column(PRICE_DECIMAL)
    income: Mapped[float] = mapped_column(PRICE_DECIMAL)


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    created_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=text("CURRENT_TIMESTAMP")
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime,
        server_default=text("CURRENT_TIMESTAMP"),
        onupdate=text("CURRENT_TIMESTAMP"),
    )


def _make_engine(url: str):
    pool_options = {} if url.startswith("sqlite") else {"pool_size": 5, "max_overflow": 10}
    return create_async_engine(url, pool_pre_ping=True, **pool_options)


def _add_missing_columns(sync_conn):
    """create_all 不会修改已有表：为已有表补上模型中新增的可空列"""
    inspector = inspect(sync_conn)
    quote = sync_conn.dialect.identifier_preparer.quote
    for table in Base.metadata.sorted_tables:
        if not inspector.has_table(table.name):
            continue
        existing = {column["name"] for column in inspector.get_columns(table.name)}
        for column in table.columns:
            if column.name in existing:
                continue
            if not column.nullable:
                logger.warning("表 %s 缺少非空列 %s，需手动迁移", table.name, column.name)
                continue
            column_type = column.type.compile(dialect=sync_conn.dialect)
            sync_conn.execute(text(
                f"ALTER TABLE {quote(table.name)} ADD COLUMN {quote(column.name)} {column_type}"
            ))
            logger.info("已为表 %s 新增列 %s", table.name, column.name)


async def _init_mysql_fallback():
    global mysql_engine, MysqlSession
    url = settings.mysql_url
    if not url or dialect == "mysql":
        return
    candidate = _make_engine(url)
    try:
        async with candidate.connect() as conn:
            await conn.execute(text("SELECT 1"))
    except Exception as exc:
        logger.warning("备用 MySQL 连接失败(%s)，已禁用回退读取", exc)
        await candidate.dispose()
        return
    mysql_engine = candidate
    MysqlSession = async_sessionmaker(candidate, expire_on_commit=False)
    logger.info("备用 MySQL 已连接: %s", url.split("@")[-1] if "@" in url else url)


async def _with_fallback(query):
    """先查主库（SQLite），无数据且已配置备用 MySQL 时再查 MySQL"""
    result = await query(Session)
    if any(result) or MysqlSession is None:
        return result
    try:
        return await query(MysqlSession)
    except Exception as exc:
        logger.warning("MySQL 回退读取失败: %s", exc)
        return result


async def init_db():
    global engine, Session, dialect
    url = settings.database_url
    engine = _make_engine(url)
    dialect = engine.dialect.name
    try:
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.run_sync(_add_missing_columns)
            await conn.execute(text("SELECT 1"))
        logger.info("数据库已连接: %s", url.split("@")[-1] if "@" in url else url)
        Session = async_sessionmaker(engine, expire_on_commit=False)
        await _init_mysql_fallback()
        return True
    except Exception as exc:
        logger.warning("数据库 %s 连接失败(%s)，回退到 SQLite", url.split("@")[-1], exc)
        await engine.dispose()
        engine = create_async_engine("sqlite+aiosqlite:///./AssetWise.db")
        dialect = engine.dialect.name
        async with engine.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.run_sync(_add_missing_columns)
        Session = async_sessionmaker(engine, expire_on_commit=False)
        return False


async def backup_to_sqlite(path: str = "AssetWise.db") -> dict[str, int]:
    """主库为 MySQL 时，把全部表复制到 SQLite 备份文件，返回各表行数"""
    if dialect != "mysql":
        return {}
    tables = {}
    async with engine.connect() as source:
        for table in Base.metadata.sorted_tables:
            result = await source.execute(table.select())
            tables[table] = [dict(row._mapping) for row in result.all()]
    target = create_async_engine(f"sqlite+aiosqlite:///{path}")
    try:
        async with target.begin() as conn:
            await conn.run_sync(Base.metadata.create_all)
            await conn.run_sync(_add_missing_columns)
            for table, rows in tables.items():
                await conn.execute(table.delete())
                for offset in range(0, len(rows), 5000):
                    await conn.execute(table.insert(), rows[offset:offset + 5000])
    finally:
        await target.dispose()
    counts = {table.name: len(rows) for table, rows in tables.items()}
    logger.info("MySQL 已备份到 %s: %s", path, counts)
    return counts


async def close_db():
    if engine:
        await engine.dispose()
    if mysql_engine:
        await mysql_engine.dispose()


def rows_to_dict(rows) -> list[dict]:
    """统一行格式：date→字符串、价格→float、volume→int（兼容 MySQL DECIMAL/DATE 与 SQLite）"""
    return [
        {
            "date": str(row["date"]),
            "open": float(row["open"]),
            "high": float(row["high"]),
            "low": float(row["low"]),
            "close": float(row["close"]),
            "volume": int(row["volume"]),
        }
        for row in rows
    ]


async def load_rows(symbol: str, start: str | None = None, limit: int | None = None):
    """读取行情（SQLite 优先，无数据回退 MySQL），按日期升序返回"""
    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text(
                    "SELECT `date`, `open`, `high`, `low`, `close`, volume "
                    "FROM daily_ohlcv "
                    "WHERE symbol = :symbol AND (:start IS NULL OR `date` >= :start) "
                    "ORDER BY `date` ASC"
                    + (" LIMIT :limit" if limit else "")
                ),
                {"symbol": symbol, "start": start, "limit": limit},
            )
            return rows_to_dict(result.mappings().all())

    return await _with_fallback(query)


async def load_latest(symbol: str, count: int = 10):
    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text(
                    "SELECT `date`, `open`, `high`, `low`, `close`, volume "
                    "FROM daily_ohlcv "
                    "WHERE symbol = :symbol ORDER BY `date` DESC LIMIT :count"
                ),
                {"symbol": symbol, "count": count},
            )
            return list(reversed(rows_to_dict(result.mappings().all())))

    return await _with_fallback(query)


async def upsert_rows(symbol: str, rows: list[dict]):
    """写入/更新行情数据"""
    if not rows:
        return
    async with Session() as session:
        if dialect == "mysql":
            stmt = text(
                "INSERT INTO daily_ohlcv (symbol, `date`, `open`, `high`, `low`, `close`, volume) "
                "VALUES (:symbol, :date, :open, :high, :low, :close, :volume) "
                "ON DUPLICATE KEY UPDATE `open`=VALUES(`open`), `high`=VALUES(`high`), "
                "`low`=VALUES(`low`), `close`=VALUES(`close`), volume=VALUES(volume)"
            )
        else:
            stmt = text(
                "INSERT INTO daily_ohlcv (symbol, `date`, `open`, `high`, `low`, `close`, volume) "
                "VALUES (:symbol, :date, :open, :high, :low, :close, :volume) "
                "ON CONFLICT(symbol, `date`) DO UPDATE SET `open`=excluded.`open`, "
                "`high`=excluded.`high`, `low`=excluded.`low`, `close`=excluded.`close`, "
                "volume=excluded.volume"
            )
        for row in rows:
            await session.execute(stmt, {"symbol": symbol, **row})
        await session.commit()


async def load_holdings():
    """读取持仓数据（SQLite 优先，无数据回退 MySQL），返回 (数量, 加仓金额, 自定义资产币种)"""
    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text("SELECT symbol, quantity, addition, currency FROM holdings ORDER BY symbol")
            )
            quantities = {}
            additions = {}
            currencies = {}
            for row in result.mappings().all():
                if row["quantity"] is not None:
                    quantities[row["symbol"]] = float(row["quantity"])
                if row["addition"] is not None:
                    additions[row["symbol"]] = float(row["addition"])
                if row["currency"]:
                    currencies[row["symbol"]] = row["currency"]
            return quantities, additions, currencies

    return await _with_fallback(query)


async def save_holdings(quantities: dict, additions: dict, currencies: dict):
    """覆盖式保存持仓数据"""
    symbols = sorted(set(quantities) | set(additions) | set(currencies))
    async with Session() as session:
        await session.execute(text("DELETE FROM holdings"))
        for symbol in symbols:
            await session.execute(
                text(
                    "INSERT INTO holdings (symbol, quantity, addition, currency) "
                    "VALUES (:symbol, :quantity, :addition, :currency)"
                ),
                {
                    "symbol": symbol,
                    "quantity": quantities.get(symbol),
                    "addition": additions.get(symbol),
                    "currency": currencies.get(symbol),
                },
            )
        await session.commit()


async def save_strategies(symbol: str, period: str, items: list[dict]):
    """覆盖式保存某标的、某区间下的全部策略"""
    async with Session() as session:
        await session.execute(
            text("DELETE FROM strategies WHERE symbol = :symbol AND period = :period"),
            {"symbol": symbol, "period": period},
        )
        for item in items:
            await session.execute(
                text(
                    "INSERT INTO strategies (symbol, period, name, description, total_return, "
                    "profit, latest_type, latest_text, buys, sells, stats) VALUES "
                    "(:symbol, :period, :name, :description, :total_return, :profit, "
                    ":latest_type, :latest_text, :buys, :sells, :stats)"
                ),
                {
                    "symbol": symbol,
                    "period": period,
                    **{k: item.get(k) for k in (
                        "name", "description", "total_return", "profit",
                        "latest_type", "latest_text",
                    )},
                    **{k: json.dumps(item.get(k) or [], ensure_ascii=False)
                       for k in ("buys", "sells", "stats")},
                },
            )
        await session.commit()


async def load_strategies(symbol: str | None = None, period: str | None = None):
    """读取已保存的策略，可按标的 / 区间过滤"""
    clauses, params = [], {}
    if symbol:
        clauses.append("symbol = :symbol")
        params["symbol"] = symbol
    if period:
        clauses.append("period = :period")
        params["period"] = period
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text(
                    "SELECT symbol, period, name, description, total_return, profit, "
                    "latest_type, latest_text, buys, sells, stats, updated_at "
                    f"FROM strategies {where} ORDER BY symbol, period, profit DESC"
                ),
                params,
            )
            rows = []
            for row in result.mappings().all():
                item = dict(row)
                for key in ("buys", "sells", "stats"):
                    if isinstance(item[key], str):
                        item[key] = json.loads(item[key])
                for key in ("total_return", "profit"):
                    if item[key] is not None:
                        item[key] = float(item[key])
                item["updated_at"] = str(item["updated_at"])
                rows.append(item)
            return rows

    return await _with_fallback(query)


async def save_bill(month: str, data: dict, source_name: str | None):
    """按月份覆盖保存解析后的账单"""
    async with Session() as session:
        await session.execute(text("DELETE FROM bills WHERE month = :month"), {"month": month})
        await session.execute(
            text(
                "INSERT INTO bills (month, data, source_name) "
                "VALUES (:month, :data, :source_name)"
            ),
            {
                "month": month,
                "data": json.dumps(data, ensure_ascii=False),
                "source_name": source_name,
            },
        )
        await session.commit()


async def load_bills() -> list[dict]:
    """读取全部账单，按月份倒序"""

    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text(
                    "SELECT month, data, source_name, updated_at FROM bills "
                    "ORDER BY month DESC"
                )
            )
            rows = []
            for row in result.mappings().all():
                item = dict(row)
                if isinstance(item["data"], str):
                    item["data"] = json.loads(item["data"])
                item["updated_at"] = str(item["updated_at"])
                rows.append(item)
            return rows

    return await _with_fallback(query)


async def save_bill_days(days: list[dict]):
    """按日期覆盖保存每日收支 [{day, expense, income}]"""
    if not days:
        return
    async with Session() as session:
        for item in days:
            await session.execute(text("DELETE FROM bill_days WHERE day = :day"), {"day": item["day"]})
            await session.execute(
                text("INSERT INTO bill_days (day, expense, income) VALUES (:day, :expense, :income)"),
                item,
            )
        await session.commit()


async def load_bill_days() -> list[dict]:
    """读取全部每日收支，按日期升序"""

    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text("SELECT day, expense, income FROM bill_days ORDER BY day")
            )
            return [
                {"day": row["day"], "expense": float(row["expense"]), "income": float(row["income"])}
                for row in result.mappings().all()
            ]

    return await _with_fallback(query)


async def delete_bill(month: str) -> int:
    async with Session() as session:
        result = await session.execute(
            text("DELETE FROM bills WHERE month = :month"), {"month": month}
        )
        await session.commit()
        return result.rowcount


async def load_user(username: str) -> dict | None:
    """按用户名读取用户记录"""
    async with Session() as session:
        result = await session.execute(
            text("SELECT id, username, password_hash FROM users WHERE username = :username"),
            {"username": username},
        )
        row = result.mappings().first()
        return dict(row) if row else None


async def create_user(username: str, password_hash: str) -> None:
    """创建用户"""
    async with Session() as session:
        await session.execute(
            text(
                "INSERT INTO users (username, password_hash, created_at) "
                "VALUES (:username, :password_hash, :created_at)"
            ),
            {
                "username": username,
                "password_hash": password_hash,
                "created_at": _now(),
            },
        )
        await session.commit()


async def set_user_password(username: str, password_hash: str) -> bool:
    """更新密码，用户不存在则创建；返回是否为新建"""
    if not await load_user(username):
        await create_user(username, password_hash)
        return True
    async with Session() as session:
        await session.execute(
            text("UPDATE users SET password_hash = :password_hash WHERE username = :username"),
            {"username": username, "password_hash": password_hash},
        )
        await session.commit()
    return False


async def ensure_default_user():
    """用户表为空时，用 ADMIN_PASSWORD 创建 admin；未配置则提示用 set_password.py 创建"""
    from app.security import hash_password

    async with Session() as session:
        count = (await session.execute(text("SELECT COUNT(*) FROM users"))).scalar()
    if count:
        return
    if not settings.admin_password:
        logger.warning("尚无账号：请运行 python set_password.py <用户名> 创建，或在 .env 设置 ADMIN_PASSWORD")
        return
    await create_user("admin", hash_password(settings.admin_password))
    logger.info("用户表为空，已用 ADMIN_PASSWORD 创建账号 admin")
