from pydantic_settings import BaseSettings
from typing import Optional


class Settings(BaseSettings):
    # 应用配置
    app_name: str = "NAS100 Data Fetcher"
    debug: bool = True
    
    # 数据库配置
    database_url: str = "sqlite+aiosqlite:///./nas100.db"
    
    # API配置
    api_host: str = "0.0.0.0"
    api_port: int = 8000
    
    # 前端URL
    frontend_url: str = "http://localhost:5173"
    
    # 纳斯达克100指数代码
    nas100_symbol: str = "^NDX"
    
    # 股票列表 (前100家公司示例)
    nas100_stocks: list = [
        "AAPL", "MSFT", "AMZN", "NVDA", "TSLA",
        "GOOG", "META", "AVGO", "ASML", "COST",
        "NFLX", "CMCSA", "AMD", "CSCO", "QCOM",
        "ADP", "ADBE", "INTC", "INTU", "SNPS",
        "AMGN", "PEP", "TEAM", "TXN", "CHTR",
        "REGN", "ABNB", "MELI", "CDNS", "ISRG",
    ]
    
    class Config:
        env_file = ".env"
        case_sensitive = False


settings = Settings()
