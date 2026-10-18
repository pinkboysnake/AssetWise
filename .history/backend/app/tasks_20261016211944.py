import yfinance as yf
from datetime import datetime, timedelta
import logging
from app.config import settings

logger = logging.getLogger(__name__)


async def fetch_nas100_data_task():
    """
    异步任务：获取纳斯达克100指数和相关股票数据
    """
    try:
        logger.info("开始获取纳斯达克100数据...")
        
        # 获取纳斯达克100指数
        nas100_data = yf.download(
            settings.nas100_symbol,
            period="1d",
            progress=False
        )
        
        logger.info(f"纳斯达克100数据获取成功: {nas100_data}")
        
        # 获取纳斯达克100成份股数据
        stocks_data = {}
        for symbol in settings.nas100_stocks:
            try:
                stock_data = yf.download(
                    symbol,
                    period="1d",
                    progress=False
                )
                if not stock_data.empty:
                    stocks_data[symbol] = stock_data.iloc[-1].to_dict()
                    logger.info(f"获取 {symbol} 数据成功")
            except Exception as e:
                logger.warning(f"获取 {symbol} 数据失败: {str(e)}")
        
        logger.info(f"成功获取 {len(stocks_data)} 支股票数据")
        
        # 这里可以添加数据保存到数据库的逻辑
        return {
            "status": "success",
            "nas100": nas100_data.iloc[-1].to_dict() if not nas100_data.empty else None,
            "stocks": stocks_data,
            "timestamp": datetime.now().isoformat()
        }
        
    except Exception as e:
        logger.error(f"获取纳斯达克100数据失败: {str(e)}")
        return {
            "status": "error",
            "message": str(e),
            "timestamp": datetime.now().isoformat()
        }


async def get_latest_nas100_data():
    """
    获取最新的纳斯达克100数据
    """
    try:
        nas100 = yf.Ticker(settings.nas100_symbol)
        data = nas100.history(period="1d")
        
        if not data.empty:
            latest = data.iloc[-1]
            return {
                "symbol": settings.nas100_symbol,
                "price": float(latest['Close']),
                "high": float(latest['High']),
                "low": float(latest['Low']),
                "open": float(latest['Open']),
                "volume": int(latest['Volume']),
                "timestamp": datetime.now().isoformat()
            }
        return None
    except Exception as e:
        logger.error(f"获取纳斯达克100数据失败: {str(e)}")
        return None


async def get_stock_data(symbol: str, period: str = "1mo"):
    """
    获取单只股票数据
    
    Args:
        symbol: 股票代码
        period: 时间周期 (1d, 5d, 1mo, 3mo, 6mo, 1y, 2y, 5y, 10y, ytd, max)
    """
    try:
        stock = yf.Ticker(symbol)
        data = stock.history(period=period)
        
        # 转换为列表格式
        result = []
        for date, row in data.iterrows():
            result.append({
                "date": date.strftime("%Y-%m-%d"),
                "open": float(row['Open']),
                "high": float(row['High']),
                "low": float(row['Low']),
                "close": float(row['Close']),
                "volume": int(row['Volume']),
            })
        
        return result
    except Exception as e:
        logger.error(f"获取 {symbol} 数据失败: {str(e)}")
        return None
