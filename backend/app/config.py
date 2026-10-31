from pydantic_settings import BaseSettings
from typing import Optional


class Settings(BaseSettings):
    # 应用配置
    app_name: str = "AssetWise"
    debug: bool = True
    
    # 数据库配置 (支持 MySQL: mysql+aiomysql://user:pass@host:3306/db)
    database_url: str = "sqlite+aiosqlite:///./AssetWise.db"
    # 备用 MySQL：主库为 SQLite 且无数据时才读取，留空则不启用
    mysql_url: str = ""
    
    # Redis 缓存配置
    redis_url: str = "redis://localhost:6379/0"
    redis_ttl_short: int = 300       # 短周期 (1d/5d/1mo) 缓存秒数
    redis_ttl_long: int = 21600      # 长周期 (3mo+) 缓存秒数

    # API配置
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    
    # JWT 认证配置
    jwt_secret: str = "assetwise-secret-key-change-in-production"
    jwt_algorithm: str = "HS256"
    jwt_expire_minutes: int = 1440  # 令牌有效期（分钟），默认 24 小时
    
    # 登录验证码配置
    captcha_ttl_seconds: int = 300  # 验证码有效期（秒），Redis 缓存
    
    # 前端URL
    frontend_url: str = "http://localhost:5173"
    
    # 纳斯达克100指数代码
    nas100_symbol: str = "^NDX"
    
    # 股票列表 (前100家公司示例)
    nas100_stocks: list = [
        "^GSPC",
        "AAPL", "MSFT", "AMZN", "NVDA", "TSLA",
        "GOOG", "META", "AVGO", "ASML", "COST",
        "NFLX", "CMCSA", "AMD", "CSCO", "QCOM",
        "ADP", "ADBE", "INTC", "INTU", "SNPS",
        "AMGN", "PEP", "TEAM", "TXN", "CHTR",
        "REGN", "ABNB", "MELI", "CDNS", "ISRG",
        "BTC-USD", "ETH-USD", "SOL-USD", "DOGE-USD", "PEPE24478-USD",
        "RWUSD-USD", "^IRX", "^FVX", "^TNX", "^TYX",
        "^FTSE", "^N225", "^KS11",
    ]
    
    class Config:
        env_file = ".env"
        case_sensitive = False


settings = Settings()
