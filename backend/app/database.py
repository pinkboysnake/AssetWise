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


class Strategy(Base):
    __tablename__ = "strategies"
    __table_args__ = (
        UniqueConstraint("username", "symbol", "period", "name", name="uk_user_strategy"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), index=True, default="admin")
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

    username: Mapped[str] = mapped_column(String(64), primary_key=True, default="admin")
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

    username: Mapped[str] = mapped_column(String(64), primary_key=True, default="admin")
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


class PaperAccount(Base):
    __tablename__ = "paper_accounts"

    username: Mapped[str] = mapped_column(String(64), primary_key=True)
    initial_cash: Mapped[float] = mapped_column(PRICE_DECIMAL, default=100000.0)
    cash: Mapped[float] = mapped_column(PRICE_DECIMAL, default=100000.0)
    commission_rate: Mapped[float] = mapped_column(
        Numeric(10, 6, asdecimal=False), default=0.001
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime,
        server_default=text("CURRENT_TIMESTAMP"),
        onupdate=text("CURRENT_TIMESTAMP"),
    )


class PaperPosition(Base):
    __tablename__ = "paper_positions"

    username: Mapped[str] = mapped_column(String(64), primary_key=True)
    symbol: Mapped[str] = mapped_column(String(16), primary_key=True)
    quantity: Mapped[float] = mapped_column(PRICE_DECIMAL)
    avg_cost: Mapped[float] = mapped_column(PRICE_DECIMAL)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime,
        server_default=text("CURRENT_TIMESTAMP"),
        onupdate=text("CURRENT_TIMESTAMP"),
    )


class PaperOrder(Base):
    __tablename__ = "paper_orders"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    username: Mapped[str] = mapped_column(String(64), index=True)
    symbol: Mapped[str] = mapped_column(String(16), index=True)
    side: Mapped[str] = mapped_column(String(8))
    quantity: Mapped[float] = mapped_column(PRICE_DECIMAL)
    price: Mapped[float] = mapped_column(PRICE_DECIMAL)
    amount: Mapped[float] = mapped_column(PRICE_DECIMAL)
    fee: Mapped[float] = mapped_column(PRICE_DECIMAL)
    realized_pnl: Mapped[float | None] = mapped_column(PRICE_DECIMAL, nullable=True)
    note: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, server_default=text("CURRENT_TIMESTAMP")
    )


def _make_engine(url: str):
    pool_options = {} if url.startswith("sqlite") else {"pool_size": 5, "max_overflow": 10}
    return create_async_engine(url, pool_pre_ping=True, **pool_options)


def _legacy_owner(sync_conn, inspector) -> str:
    if inspector.has_table("users"):
        row = sync_conn.execute(
            text("SELECT username FROM users ORDER BY id ASC LIMIT 1")
        ).first()
        if row and row[0]:
            return str(row[0])
    return "admin"


def _migrate_user_scoped_tables(sync_conn):
    """将旧版无 username 列的 strategies / bills / bill_days 表平滑升级为多用户隔离表"""
    inspector = inspect(sync_conn)
    owner = _legacy_owner(sync_conn, inspector)
    is_sqlite = sync_conn.dialect.name == "sqlite"

    if inspector.has_table("strategies"):
        cols = {c["name"] for c in inspector.get_columns("strategies")}
        if "username" not in cols:
            if is_sqlite:
                sync_conn.execute(text("ALTER TABLE strategies RENAME TO _legacy_strategies"))
                Strategy.__table__.create(sync_conn)
                sync_conn.execute(
                    text(
                        "INSERT INTO strategies (username, symbol, period, name, description, "
                        "total_return, profit, latest_type, latest_text, buys, sells, stats, updated_at) "
                        "SELECT :owner, symbol, period, name, description, total_return, profit, "
                        "latest_type, latest_text, buys, sells, stats, updated_at FROM _legacy_strategies"
                    ),
                    {"owner": owner},
                )
                sync_conn.execute(text("DROP TABLE _legacy_strategies"))
            else:
                sync_conn.execute(
                    text("ALTER TABLE strategies ADD COLUMN username VARCHAR(64) NOT NULL DEFAULT 'admin' AFTER id")
                )
                sync_conn.execute(text("UPDATE strategies SET username = :owner"), {"owner": owner})
                idx_names = {idx["name"] for idx in inspector.get_indexes("strategies")}
                if "uk_strategy" in idx_names:
                    sync_conn.execute(text("ALTER TABLE strategies DROP INDEX uk_strategy"))
                sync_conn.execute(
                    text("ALTER TABLE strategies ADD UNIQUE KEY uk_user_strategy (username, symbol, period, name)")
                )
                sync_conn.execute(text("ALTER TABLE strategies ADD KEY ix_strategies_username (username)"))
            logger.info("已将 strategies 表升级为按用户隔离（存量归属: %s）", owner)

    if inspector.has_table("bills"):
        cols = {c["name"] for c in inspector.get_columns("bills")}
        if "username" not in cols:
            if is_sqlite:
                sync_conn.execute(text("ALTER TABLE bills RENAME TO _legacy_bills"))
                Bill.__table__.create(sync_conn)
                sync_conn.execute(
                    text(
                        "INSERT INTO bills (username, month, data, source_name, updated_at) "
                        "SELECT :owner, month, data, source_name, updated_at FROM _legacy_bills"
                    ),
                    {"owner": owner},
                )
                sync_conn.execute(text("DROP TABLE _legacy_bills"))
            else:
                sync_conn.execute(
                    text("ALTER TABLE bills ADD COLUMN username VARCHAR(64) NOT NULL DEFAULT 'admin' FIRST")
                )
                sync_conn.execute(text("UPDATE bills SET username = :owner"), {"owner": owner})
                sync_conn.execute(text("ALTER TABLE bills DROP PRIMARY KEY, ADD PRIMARY KEY (username, month)"))
            logger.info("已将 bills 表升级为按用户隔离（存量归属: %s）", owner)

    if inspector.has_table("bill_days"):
        cols = {c["name"] for c in inspector.get_columns("bill_days")}
        if "username" not in cols:
            if is_sqlite:
                sync_conn.execute(text("ALTER TABLE bill_days RENAME TO _legacy_bill_days"))
                BillDay.__table__.create(sync_conn)
                sync_conn.execute(
                    text(
                        "INSERT INTO bill_days (username, day, expense, income) "
                        "SELECT :owner, day, expense, income FROM _legacy_bill_days"
                    ),
                    {"owner": owner},
                )
                sync_conn.execute(text("DROP TABLE _legacy_bill_days"))
            else:
                sync_conn.execute(
                    text("ALTER TABLE bill_days ADD COLUMN username VARCHAR(64) NOT NULL DEFAULT 'admin' FIRST")
                )
                sync_conn.execute(text("UPDATE bill_days SET username = :owner"), {"owner": owner})
                sync_conn.execute(text("ALTER TABLE bill_days DROP PRIMARY KEY, ADD PRIMARY KEY (username, day)"))
            logger.info("已将 bill_days 表升级为按用户隔离（存量归属: %s）", owner)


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
            await conn.run_sync(_migrate_user_scoped_tables)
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
            await conn.run_sync(_migrate_user_scoped_tables)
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
            await conn.run_sync(_migrate_user_scoped_tables)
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
    """批量写入/更新行情数据"""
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
        params = [{"symbol": symbol, **row} for row in rows]
        for offset in range(0, len(params), 1000):
            await session.execute(stmt, params[offset:offset + 1000])
        await session.commit()


async def save_strategies(username: str, symbol: str, period: str, items: list[dict]):
    """覆盖式保存某用户、某标的、某区间下的全部策略"""
    async with Session() as session:
        await session.execute(
            text(
                "DELETE FROM strategies "
                "WHERE username = :username AND symbol = :symbol AND period = :period"
            ),
            {"username": username, "symbol": symbol, "period": period},
        )
        if items:
            stmt = text(
                "INSERT INTO strategies (username, symbol, period, name, description, total_return, "
                "profit, latest_type, latest_text, buys, sells, stats) VALUES "
                "(:username, :symbol, :period, :name, :description, :total_return, :profit, "
                ":latest_type, :latest_text, :buys, :sells, :stats)"
            )
            params = [
                {
                    "username": username,
                    "symbol": symbol,
                    "period": period,
                    **{k: item.get(k) for k in (
                        "name", "description", "total_return", "profit",
                        "latest_type", "latest_text",
                    )},
                    **{k: json.dumps(item.get(k) or [], ensure_ascii=False)
                       for k in ("buys", "sells", "stats")},
                }
                for item in items
            ]
            await session.execute(stmt, params)
        await session.commit()


async def load_strategies(
    username: str, symbol: str | None = None, period: str | None = None
):
    """读取当前用户已保存的策略，可按标的 / 区间过滤"""
    clauses = ["username = :username"]
    params: dict[str, object] = {"username": username}
    if symbol:
        clauses.append("symbol = :symbol")
        params["symbol"] = symbol
    if period:
        clauses.append("period = :period")
        params["period"] = period
    where = f"WHERE {' AND '.join(clauses)}"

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


async def save_bill(username: str, month: str, data: dict, source_name: str | None):
    """按用户+月份覆盖保存解析后的账单"""
    async with Session() as session:
        if dialect == "mysql":
            stmt = text(
                "INSERT INTO bills (username, month, data, source_name) "
                "VALUES (:username, :month, :data, :source_name) "
                "ON DUPLICATE KEY UPDATE data=VALUES(data), source_name=VALUES(source_name)"
            )
        else:
            stmt = text(
                "INSERT INTO bills (username, month, data, source_name) "
                "VALUES (:username, :month, :data, :source_name) "
                "ON CONFLICT(username, month) DO UPDATE SET "
                "data=excluded.data, source_name=excluded.source_name, "
                "updated_at=CURRENT_TIMESTAMP"
            )
        await session.execute(
            stmt,
            {
                "username": username,
                "month": month,
                "data": json.dumps(data, ensure_ascii=False),
                "source_name": source_name,
            },
        )
        await session.commit()


async def load_bills(username: str) -> list[dict]:
    """读取当前用户的全部账单，按月份倒序"""

    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text(
                    "SELECT month, data, source_name, updated_at FROM bills "
                    "WHERE username = :username ORDER BY month DESC"
                ),
                {"username": username},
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


async def save_bill_days(username: str, days: list[dict], replace_month: str | None = None):
    """按用户+日期批量覆盖保存每日收支 [{day, expense, income}]；指定 replace_month 时先清空该月"""
    if not days and not replace_month:
        return
    async with Session() as session:
        if replace_month:
            await session.execute(
                text("DELETE FROM bill_days WHERE username = :username AND day LIKE :prefix"),
                {"username": username, "prefix": f"{replace_month}-%"},
            )
        if not days:
            await session.commit()
            return
        if dialect == "mysql":
            stmt = text(
                "INSERT INTO bill_days (username, day, expense, income) "
                "VALUES (:username, :day, :expense, :income) "
                "ON DUPLICATE KEY UPDATE expense=VALUES(expense), income=VALUES(income)"
            )
        else:
            stmt = text(
                "INSERT INTO bill_days (username, day, expense, income) "
                "VALUES (:username, :day, :expense, :income) "
                "ON CONFLICT(username, day) DO UPDATE SET "
                "expense=excluded.expense, income=excluded.income"
            )
        params = [{"username": username, **item} for item in days]
        for offset in range(0, len(params), 1000):
            await session.execute(stmt, params[offset:offset + 1000])
        await session.commit()


async def load_bill_days(username: str) -> list[dict]:
    """读取当前用户的全部每日收支，按日期升序"""

    async def query(factory):
        async with factory() as session:
            result = await session.execute(
                text(
                    "SELECT day, expense, income FROM bill_days "
                    "WHERE username = :username ORDER BY day"
                ),
                {"username": username},
            )
            return [
                {"day": row["day"], "expense": float(row["expense"]), "income": float(row["income"])}
                for row in result.mappings().all()
            ]

    return await _with_fallback(query)


async def delete_bill(username: str, month: str) -> int:
    """删除当前用户某月账单，并同步清理该月每日明细"""
    async with Session() as session:
        result = await session.execute(
            text("DELETE FROM bills WHERE username = :username AND month = :month"),
            {"username": username, "month": month},
        )
        await session.execute(
            text("DELETE FROM bill_days WHERE username = :username AND day LIKE :prefix"),
            {"username": username, "prefix": f"{month}-%"},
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


async def _ensure_paper_account_in_session(session, username: str) -> dict:
    result = await session.execute(
        text(
            "SELECT username, initial_cash, cash, commission_rate, updated_at "
            "FROM paper_accounts WHERE username = :username"
        ),
        {"username": username},
    )
    row = result.mappings().first()
    if row:
        return {
            "username": row["username"],
            "initial_cash": float(row["initial_cash"]),
            "cash": float(row["cash"]),
            "commission_rate": float(row["commission_rate"]),
            "updated_at": str(row["updated_at"]),
        }
    now = _now()
    await session.execute(
        text(
            "INSERT INTO paper_accounts (username, initial_cash, cash, commission_rate, updated_at) "
            "VALUES (:username, 100000.0, 100000.0, 0.001, :updated_at)"
        ),
        {"username": username, "updated_at": now},
    )
    return {
        "username": username,
        "initial_cash": 100000.0,
        "cash": 100000.0,
        "commission_rate": 0.001,
        "updated_at": now,
    }


async def _read_paper_state_in_session(session, username: str) -> dict:
    account = await _ensure_paper_account_in_session(session, username)

    pos_result = await session.execute(
        text(
            "SELECT symbol, quantity, avg_cost, updated_at "
            "FROM paper_positions WHERE username = :username ORDER BY symbol ASC"
        ),
        {"username": username},
    )
    positions = [
        {
            "symbol": row["symbol"],
            "quantity": float(row["quantity"]),
            "avg_cost": float(row["avg_cost"]),
            "updated_at": str(row["updated_at"]),
        }
        for row in pos_result.mappings().all()
        if float(row["quantity"]) > 1e-9
    ]

    ord_result = await session.execute(
        text(
            "SELECT id, symbol, side, quantity, price, amount, fee, realized_pnl, note, created_at "
            "FROM paper_orders WHERE username = :username ORDER BY id DESC LIMIT 200"
        ),
        {"username": username},
    )
    orders = [
        {
            "id": int(row["id"]),
            "symbol": row["symbol"],
            "side": row["side"],
            "quantity": float(row["quantity"]),
            "price": float(row["price"]),
            "amount": float(row["amount"]),
            "fee": float(row["fee"]),
            "realized_pnl": float(row["realized_pnl"]) if row["realized_pnl"] is not None else None,
            "note": row["note"],
            "created_at": str(row["created_at"]),
        }
        for row in ord_result.mappings().all()
    ]

    pnl_sum = (
        await session.execute(
            text(
                "SELECT COALESCE(SUM(realized_pnl), 0) "
                "FROM paper_orders WHERE username = :username AND realized_pnl IS NOT NULL"
            ),
            {"username": username},
        )
    ).scalar()

    return {
        "account": account,
        "positions": positions,
        "orders": orders,
        "realized_pnl_total": float(pnl_sum or 0.0),
    }


async def load_paper_state(username: str) -> dict:
    """读取当前用户的模拟盘账户、持仓与成交记录"""
    async with Session() as session:
        state = await _read_paper_state_in_session(session, username)
        await session.commit()
        return state


async def execute_paper_order(
    username: str,
    symbol: str,
    side: str,
    quantity: float,
    price: float,
    note: str | None = None,
) -> dict:
    """执行模拟盘买入或卖出，返回最新订单与账户状态"""
    if quantity <= 0 or price <= 0:
        raise ValueError("数量与成交价格必须大于 0")
    now = _now()
    async with Session() as session:
        account = await _ensure_paper_account_in_session(session, username)
        cash = account["cash"]
        rate = account["commission_rate"]

        pos_row = (
            await session.execute(
                text(
                    "SELECT quantity, avg_cost FROM paper_positions "
                    "WHERE username = :username AND symbol = :symbol"
                ),
                {"username": username, "symbol": symbol},
            )
        ).mappings().first()
        old_qty = float(pos_row["quantity"]) if pos_row else 0.0
        old_avg = float(pos_row["avg_cost"]) if pos_row else 0.0

        realized_pnl = None
        if side == "BUY":
            amount = quantity * price
            fee = amount * rate
            total_cost = amount + fee
            if cash + 1e-8 < total_cost:
                raise ValueError(
                    f"可用现金不足：需要 {total_cost:.2f}，当前可用 {cash:.2f}"
                )
            new_cash = max(0.0, cash - total_cost)
            new_qty = old_qty + quantity
            new_avg = (old_qty * old_avg + total_cost) / new_qty
            if pos_row:
                await session.execute(
                    text(
                        "UPDATE paper_positions SET quantity = :qty, avg_cost = :avg, updated_at = :now "
                        "WHERE username = :username AND symbol = :symbol"
                    ),
                    {
                        "qty": new_qty,
                        "avg": new_avg,
                        "now": now,
                        "username": username,
                        "symbol": symbol,
                    },
                )
            else:
                await session.execute(
                    text(
                        "INSERT INTO paper_positions (username, symbol, quantity, avg_cost, updated_at) "
                        "VALUES (:username, :symbol, :qty, :avg, :now)"
                    ),
                    {
                        "username": username,
                        "symbol": symbol,
                        "qty": new_qty,
                        "avg": new_avg,
                        "now": now,
                    },
                )
        elif side == "SELL":
            if old_qty + 1e-8 < quantity:
                raise ValueError(
                    f"持仓数量不足：当前持有 {old_qty:.6g}，尝试卖出 {quantity:.6g}"
                )
            sell_qty = min(quantity, old_qty)
            quantity = sell_qty
            amount = sell_qty * price
            fee = amount * rate
            proceeds = amount - fee
            realized_pnl = proceeds - old_avg * sell_qty
            new_cash = cash + proceeds
            remaining_qty = old_qty - sell_qty
            if remaining_qty <= 1e-9:
                await session.execute(
                    text(
                        "DELETE FROM paper_positions WHERE username = :username AND symbol = :symbol"
                    ),
                    {"username": username, "symbol": symbol},
                )
            else:
                await session.execute(
                    text(
                        "UPDATE paper_positions SET quantity = :qty, updated_at = :now "
                        "WHERE username = :username AND symbol = :symbol"
                    ),
                    {
                        "qty": remaining_qty,
                        "now": now,
                        "username": username,
                        "symbol": symbol,
                    },
                )
        else:
            raise ValueError("不支持的交易方向")

        await session.execute(
            text(
                "UPDATE paper_accounts SET cash = :cash, updated_at = :now "
                "WHERE username = :username"
            ),
            {"cash": new_cash, "now": now, "username": username},
        )
        await session.execute(
            text(
                "INSERT INTO paper_orders "
                "(username, symbol, side, quantity, price, amount, fee, realized_pnl, note, created_at) "
                "VALUES (:username, :symbol, :side, :quantity, :price, :amount, :fee, :realized_pnl, :note, :now)"
            ),
            {
                "username": username,
                "symbol": symbol,
                "side": side,
                "quantity": quantity,
                "price": price,
                "amount": amount,
                "fee": fee,
                "realized_pnl": realized_pnl,
                "note": note.strip() if note and note.strip() else None,
                "now": now,
            },
        )
        state = await _read_paper_state_in_session(session, username)
        await session.commit()
        return {
            "order": state["orders"][0] if state["orders"] else None,
            **state,
        }


async def reset_paper_account(
    username: str, initial_cash: float = 100000.0, commission_rate: float = 0.001
) -> dict:
    """重置当前用户的模拟盘账户，清空持仓与成交记录"""
    now = _now()
    async with Session() as session:
        await _ensure_paper_account_in_session(session, username)
        await session.execute(
            text("DELETE FROM paper_positions WHERE username = :username"),
            {"username": username},
        )
        await session.execute(
            text("DELETE FROM paper_orders WHERE username = :username"),
            {"username": username},
        )
        await session.execute(
            text(
                "UPDATE paper_accounts SET initial_cash = :initial_cash, cash = :cash, "
                "commission_rate = :rate, updated_at = :now WHERE username = :username"
            ),
            {
                "initial_cash": initial_cash,
                "cash": initial_cash,
                "rate": commission_rate,
                "now": now,
                "username": username,
            },
        )
        state = await _read_paper_state_in_session(session, username)
        await session.commit()
        return state


async def adjust_paper_cash(username: str, amount: float) -> dict:
    """调整模拟盘可用资金（正数为追加本金，负数为转出资金）"""
    if abs(amount) < 1e-8:
        raise ValueError("调整金额不能为 0")
    now = _now()
    async with Session() as session:
        account = await _ensure_paper_account_in_session(session, username)
        new_cash = account["cash"] + amount
        if new_cash < -1e-8:
            raise ValueError(f"可用现金不足，当前可用 {account['cash']:.2f}")
        new_cash = max(0.0, new_cash)
        new_initial = max(0.0, account["initial_cash"] + amount)
        await session.execute(
            text(
                "UPDATE paper_accounts SET cash = :cash, initial_cash = :initial_cash, updated_at = :now "
                "WHERE username = :username"
            ),
            {
                "cash": new_cash,
                "initial_cash": new_initial,
                "now": now,
                "username": username,
            },
        )
        state = await _read_paper_state_in_session(session, username)
        await session.commit()
        return state
