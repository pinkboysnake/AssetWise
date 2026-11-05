import json
import logging
import time

from app.config import settings

logger = logging.getLogger(__name__)


class MemoryCache:
    """进程内缓存，Redis 不可用时的回退实现"""

    def __init__(self):
        self._store = {}

    async def get(self, key):
        entry = self._store.get(key)
        if not entry:
            return None
        if entry["expire"] < time.monotonic():
            self._store.pop(key, None)
            return None
        return entry["value"]

    async def set(self, key, value, ttl):
        self._store[key] = {"value": value, "expire": time.monotonic() + ttl}
        if len(self._store) > 4096:
            now = time.monotonic()
            expired = [k for k, v in self._store.items() if v["expire"] < now]
            for k in expired:
                self._store.pop(k, None)

    async def delete(self, key):
        self._store.pop(key, None)


class RedisCache:
    """Redis 缓存，连接失败时回退到内存缓存"""

    def __init__(self, url):
        self._url = url
        self._client = None
        self._fallback = MemoryCache()
        self.available = False

    async def connect(self):
        try:
            import redis.asyncio as redis

            self._client = redis.from_url(
                self._url, decode_responses=True, socket_connect_timeout=2
            )
            await self._client.ping()
            self.available = True
            logger.info("Redis 缓存已连接: %s", self._url)
        except Exception as exc:
            self._client = None
            self.available = False
            logger.warning("Redis 连接失败(%s)，回退到内存缓存", exc)

    async def close(self):
        if self._client:
            try:
                await self._client.aclose()
            except Exception:
                pass

    async def get(self, key):
        if self._client:
            try:
                raw = await self._client.get(key)
                return json.loads(raw) if raw else None
            except Exception as exc:
                logger.warning("Redis 读取失败，回退内存缓存: %s", exc)
                self._client = None
                self.available = False
        return await self._fallback.get(key)

    async def set(self, key, value, ttl):
        if self._client:
            try:
                await self._client.set(key, json.dumps(value), ex=ttl)
                return
            except Exception as exc:
                logger.warning("Redis 写入失败，回退内存缓存: %s", exc)
                self._client = None
                self.available = False
        await self._fallback.set(key, value, ttl)

    async def delete(self, key):
        if self._client:
            try:
                await self._client.delete(key)
                return
            except Exception as exc:
                logger.warning("Redis 删除失败，回退内存缓存: %s", exc)
                self._client = None
                self.available = False
        await self._fallback.delete(key)


cache = RedisCache(settings.redis_url)


def kline_key(symbol: str, period: str, interval: str = "1d") -> str:
    if period == "max":
        return f"kline:{symbol}:max:{interval}:v2"
    if interval == "1d":
        return f"kline:{symbol}:{period}"
    return f"kline:{symbol}:{period}:{interval}"


def quote_key(symbol: str, period: str) -> str:
    return f"quote:{symbol}:{period}"
