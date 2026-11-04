import unittest
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from functools import partial
from unittest.mock import AsyncMock, patch

import httpx

from app import tasks
from app.tasks import _history, _valid_symbol, get_latest_nas100_data


def yahoo_payload():
    timestamps = [
        int(datetime(2024, 6, 4, 0, 30, tzinfo=timezone.utc).timestamp()),
        int(datetime(2024, 6, 4, 13, 30, tzinfo=timezone.utc).timestamp()),
        int(datetime(2024, 6, 4, 13, 30, tzinfo=timezone.utc).timestamp()),
        int(datetime(2024, 6, 5, 13, 30, tzinfo=timezone.utc).timestamp()),
    ]
    return {
        "chart": {
            "error": None,
            "result": [{
                "meta": {
                    "symbol": "^NDX",
                    "exchangeTimezoneName": "America/New_York",
                    "regularMarketTime": timestamps[1],
                },
                "timestamp": timestamps,
                "indicators": {"quote": [{
                    "open": [100, 102, 103, None],
                    "high": [105, 110, 111, None],
                    "low": [95, 101, 100, None],
                    "close": [103, 108, 109, None],
                    "volume": [1000, 1100, 1200, None],
                }]},
            }],
        },
    }


def daily_payload(days, symbol="^NDX", base=100.0):
    start = datetime(2024, 1, 2, 14, 30, tzinfo=timezone.utc)
    timestamps = [int((start + timedelta(days=i)).timestamp()) for i in range(days)]
    closes = [base + i * 0.01 for i in range(days)]
    return {
        "chart": {
            "error": None,
            "result": [{
                "meta": {
                    "symbol": symbol,
                    "exchangeTimezoneName": "America/New_York",
                    "regularMarketTime": timestamps[-1],
                },
                "timestamp": timestamps,
                "indicators": {"quote": [{
                    "open": closes[:],
                    "high": [value + 0.5 for value in closes],
                    "low": [value - 0.5 for value in closes],
                    "close": closes[:],
                    "volume": [1000] * days,
                }]},
            }],
        },
    }


class NullCache:
    async def get(self, key):
        return None

    async def set(self, key, value, ttl):
        return None


@asynccontextmanager
async def yahoo_response(payload, status=200):
    requests = []

    def respond(request):
        requests.append(request)
        return httpx.Response(status, json=payload)

    client_factory = partial(httpx.AsyncClient, transport=httpx.MockTransport(respond))
    # 隔离 Redis 与数据库：缓存恒未命中、数据库为空
    with patch("app.tasks.httpx.AsyncClient", client_factory), \
            patch("app.tasks.cache", NullCache()), \
            patch("app.tasks.load_rows", AsyncMock(return_value=[])), \
            patch("app.tasks.load_latest", AsyncMock(return_value=[])), \
            patch("app.tasks.upsert_rows", AsyncMock()):
        tasks.init_http()
        try:
            yield requests
        finally:
            await tasks.close_http()


class YahooFinanceTests(unittest.IsolatedAsyncioTestCase):
    async def test_live_history_uses_two_second_cache(self):
        for period in ("5d", "10y"):
            with self.subTest(period=period):
                async with yahoo_response(yahoo_payload()):
                    with patch("app.tasks._is_live", return_value=True), \
                            patch.object(tasks.cache, "set", AsyncMock()) as cache_set:
                        await _history("^NDX", period)
                        self.assertEqual(cache_set.await_args.args[-1], 2)

    async def test_closed_market_keeps_normal_cache(self):
        async with yahoo_response(yahoo_payload()):
            with patch("app.tasks._is_live", return_value=False), \
                    patch.object(tasks.cache, "set", AsyncMock()) as cache_set:
                await _history("^NDX", "5d")
                self.assertEqual(cache_set.await_args.args[-1], tasks.settings.redis_ttl_short)

    async def test_history_parses_yahoo_ohlcv_and_market_dates(self):
        async with yahoo_response(yahoo_payload()) as requests:
            rows, metadata = await _history("^NDX", "max")

        self.assertEqual([row["date"] for row in rows], ["2024-06-03", "2024-06-04"])
        self.assertEqual(rows[-1], {
            "date": "2024-06-04",
            "open": 103.0,
            "high": 111.0,
            "low": 100.0,
            "close": 109.0,
            "volume": 1200,
        })
        self.assertEqual(metadata["symbol"], "^NDX")
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].url.host, "query1.finance.yahoo.com")
        self.assertEqual(requests[0].url.path, "/v8/finance/chart/^NDX")
        self.assertNotIn("range", requests[0].url.params)
        self.assertEqual(requests[0].url.params["period1"], "0")
        self.assertEqual(requests[0].url.params["interval"], "1d")

    async def test_latest_reports_yahoo_source_and_market_timestamp(self):
        async with yahoo_response(yahoo_payload()):
            latest = await get_latest_nas100_data()

        self.assertEqual(latest["source"], "Yahoo Finance")
        self.assertEqual(latest["symbol"], "^NDX")
        self.assertEqual(latest["price"], 109.0)
        self.assertEqual(latest["interval"], "1d")
        self.assertEqual(latest["market_time"], "2024-06-04T13:30:00+00:00")

    async def test_rate_limit_is_explicit_without_provider_fallback(self):
        async with yahoo_response({}, status=429) as requests:
            with self.assertRaisesRegex(RuntimeError, "Yahoo Finance.*429"):
                await _history("^NDX", "10y")
        self.assertEqual(len(requests), 1)

    async def test_empty_and_invalid_provider_responses_are_rejected(self):
        empty = {"chart": {"result": None, "error": {"code": "Not Found"}}}
        wrong_symbol = yahoo_payload()
        wrong_symbol["chart"]["result"][0]["meta"]["symbol"] = "NQ=F"
        invalid_prices = yahoo_payload()
        invalid_prices["chart"]["result"][0]["indicators"]["quote"][0]["low"][0] = 999
        missing_prices = yahoo_payload()
        missing_prices["chart"]["result"][0]["timestamp"] = []

        for payload in (empty, wrong_symbol, invalid_prices, missing_prices):
            with self.subTest(payload=payload):
                async with yahoo_response(payload):
                    with self.assertRaisesRegex(RuntimeError, "Yahoo Finance"):
                        await _history("^NDX", "max")

    async def test_unsupported_inputs_do_not_request_market_data(self):
        async with yahoo_response(yahoo_payload()) as requests:
            with self.assertRaises(ValueError):
                await _history("../invalid", "1y")
            with self.assertRaises(ValueError):
                await _history("^NDX", "4h")
        self.assertEqual(requests, [])

    async def test_a_few_bad_bars_are_skipped(self):
        payload = daily_payload(100)
        payload["chart"]["result"][0]["indicators"]["quote"][0]["low"][10] = 999
        async with yahoo_response(payload):
            rows, _ = await _history("^NDX", "max")
        self.assertEqual(len(rows), 99)

    async def test_close_slightly_outside_range_is_repaired(self):
        payload = daily_payload(10, symbol="JPY=X", base=150.0)
        quote = payload["chart"]["result"][0]["indicators"]["quote"][0]
        quote["close"][3] = quote["low"][3] - 0.02
        async with yahoo_response(payload):
            rows, _ = await _history("JPY=X", "max")
        self.assertEqual(len(rows), 10)
        self.assertEqual(rows[3]["low"], rows[3]["close"])

    async def test_yield_indices_may_be_negative(self):
        async with yahoo_response(daily_payload(30, symbol="^IRX", base=-0.1)):
            rows, _ = await _history("^IRX", "max")
        self.assertEqual(len(rows), 30)
        self.assertLess(rows[0]["close"], 0)

    def test_symbol_validation(self):
        for symbol in ("^NDX", "^HSI", "AAPL", "600519.SS", "BTC-USD", "GBPUSD=X", "CL=F", "PEPE24478-USD"):
            self.assertTrue(_valid_symbol(symbol), symbol)
        for symbol in ("../INVALID", "^", "", "A" * 17, "AAPL MSFT", "^^NDX"):
            self.assertFalse(_valid_symbol(symbol), symbol)


if __name__ == "__main__":
    unittest.main()