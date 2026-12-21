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

    async def get_many(self, keys):
        return [await self.get(key) for key in keys]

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
    """Redis 缓存，连接失败时回退到内存缓存并定期尝试重连"""

    RECONNECT_INTERVAL = 30.0

    def __init__(self, url):
        self._url = url
        self._client = None
        self._fallback = MemoryCache()
        self._retry_at = 0.0
        self.available = False

    async def connect(self):
        try:
            import redis.asyncio as redis

            self._client = redis.from_url(
                self._url, decode_responses=True, socket_connect_timeout=2,
                socket_timeout=1, retry_on_timeout=False,
            )
            await self._client.ping()
            self.available = True
            self._retry_at = 0.0
            logger.info("Redis 缓存已连接: %s", self._url)
        except Exception as exc:
            if self._client:
                try:
                    await self._client.aclose()
                except Exception:
                    pass
            self._client = None
            self.available = False
            self._retry_at = time.monotonic() + self.RECONNECT_INTERVAL
            logger.warning("Redis 连接失败(%s)，回退到内存缓存", exc)

    async def _drop_client(self, exc, action: str):
        logger.warning("Redis %s失败，回退内存缓存: %s", action, exc)
        broken = self._client
        self._client = None
        self.available = False
        self._retry_at = time.monotonic() + self.RECONNECT_INTERVAL
        if broken:
            try:
                await broken.aclose()
            except Exception:
                pass

    async def _ensure_client(self):
        if self._client is None and self._retry_at > 0 and time.monotonic() >= self._retry_at:
            await self.connect()
        return self._client

    async def close(self):
        self._retry_at = 0.0
        if self._client:
            try:
                await self._client.aclose()
            except Exception:
                pass
            self._client = None
            self.available = False

    async def get(self, key):
        client = await self._ensure_client()
        if client:
            try:
                raw = await client.get(key)
                return json.loads(raw) if raw else None
            except Exception as exc:
                await self._drop_client(exc, "读取")
        return await self._fallback.get(key)

    async def get_many(self, keys):
        if not keys:
            return []
        client = await self._ensure_client()
        if client:
            try:
                values = await client.mget(keys)
                return [json.loads(raw) if raw else None for raw in values]
            except Exception as exc:
                await self._drop_client(exc, "批量读取")
        return await self._fallback.get_many(keys)

    async def set(self, key, value, ttl):
        client = await self._ensure_client()
        if client:
            try:
                await client.set(key, json.dumps(value), ex=ttl)
                return
            except Exception as exc:
                await self._drop_client(exc, "写入")
        await self._fallback.set(key, value, ttl)

    async def delete(self, key):
        client = await self._ensure_client()
        if client:
            try:
                await client.delete(key)
                return
            except Exception as exc:
                await self._drop_client(exc, "删除")
        await self._fallback.delete(key)


cache = RedisCache(settings.redis_url)


def kline_key(symbol: str, period: str, interval: str = "1d") -> str:
    return f"kline:{symbol}:{period}:{interval}:v3"


def quote_key(symbol: str, period: str) -> str:
    return f"quote:{symbol}:{period}:v2"
