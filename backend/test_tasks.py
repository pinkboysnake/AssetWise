import asyncio
import unittest
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from functools import partial
from unittest.mock import AsyncMock, patch

import httpx

from app import tasks
from app.cache import MemoryCache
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
    async def test_correlation_snapshot_is_compact_complete_and_cached(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        rows = [
            {"date": (today - timedelta(days=days)).isoformat(), "close": 100, "volume": 10}
            for days in (7400, 7310, 1, 0)
        ]
        snapshot_cache = MemoryCache()
        with patch("app.tasks.cache", snapshot_cache), \
                patch.object(snapshot_cache, "set", AsyncMock(wraps=snapshot_cache.set)) as cache_set, \
                patch("app.tasks.get_stock_data", AsyncMock(return_value=rows)) as fetch:
            first = await tasks.get_correlation_history()
            second = await tasks.get_correlation_history()
            self.assertIs(first, second)
            self.assertEqual(fetch.await_count, len(tasks.CORRELATION_SYMBOLS))
            self.assertEqual(cache_set.await_args.args[-1], 300)
            self.assertEqual(set(first["history"]), set(tasks.CORRELATION_SYMBOLS))
            self.assertEqual(first["errors"], {})
            for symbol in tasks.CORRELATION_SYMBOLS:
                fetch.assert_any_await(symbol, "max")
                self.assertEqual(len(first["history"][symbol]), 3)
                self.assertEqual(first["history"][symbol][0]["date"], rows[1]["date"])
                self.assertEqual(set(first["history"][symbol][0]), {"date", "close"})

    async def test_correlation_concurrent_queries_share_one_fetch(self):
        started = asyncio.Event()
        release = asyncio.Event()
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date().isoformat()

        async def fetch_rows(symbol, period):
            started.set()
            await release.wait()
            return [{"date": today, "close": 100}]

        with patch("app.tasks.cache", MemoryCache()), \
                patch("app.tasks.get_stock_data", AsyncMock(side_effect=fetch_rows)) as fetch:
            first = asyncio.create_task(tasks.get_correlation_history())
            await started.wait()
            second = asyncio.create_task(tasks.get_correlation_history())
            release.set()
            responses = await asyncio.gather(first, second)
            self.assertEqual(responses[0], responses[1])
            self.assertEqual(fetch.await_count, len(tasks.CORRELATION_SYMBOLS))

    async def test_correlation_partial_failure_is_not_cached(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date().isoformat()

        async def fetch_rows(symbol, period):
            if symbol == "^IRX":
                raise RuntimeError("temporarily unavailable")
            return [{"date": today, "close": 100}]

        snapshot_cache = MemoryCache()
        with patch("app.tasks.cache", snapshot_cache), \
                patch.object(snapshot_cache, "set", AsyncMock()) as cache_set, \
                patch("app.tasks.get_stock_data", AsyncMock(side_effect=fetch_rows)):
            result = await tasks.get_correlation_history()
            self.assertEqual(len(result["history"]), len(tasks.CORRELATION_SYMBOLS) - 1)
            self.assertEqual(result["errors"], {"^IRX": "temporarily unavailable"})
            cache_set.assert_not_awaited()

    async def test_live_history_uses_two_second_cache(self):
        for period in ("5d", "10y", "20y"):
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

    async def test_twenty_year_history_uses_timestamps_and_clips_old_rows(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        end = datetime(today.year, today.month, today.day, 14, 30, tzinfo=timezone.utc)
        payload = daily_payload(3)
        payload["chart"]["result"][0]["timestamp"] = [
            int((end - timedelta(days=days)).timestamp())
            for days in (7321, 7320, 7319)
        ]
        async with yahoo_response(payload) as requests:
            rows, _ = await _history("^NDX", "20y")

        self.assertEqual([row["date"] for row in rows], [
            (today - timedelta(days=7320)).isoformat(),
            (today - timedelta(days=7319)).isoformat(),
        ])
        params = requests[0].url.params
        self.assertNotIn("range", params)
        self.assertEqual(int(params["period2"]) - int(params["period1"]), 7320 * 86400)
        self.assertEqual(params["interval"], "1d")

    async def test_long_history_fallback_is_not_limited_to_ten_years(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        stored = [
            {"date": (today - timedelta(days=7300)).isoformat()},
            {"date": today.isoformat()},
        ]
        for period in ("20y", "max"):
            with self.subTest(period=period):
                async with yahoo_response({}, status=503):
                    with patch("app.tasks._is_live", return_value=True), \
                            patch("app.tasks.load_rows", AsyncMock(return_value=stored)) as load_rows, \
                            patch("app.tasks.load_latest", AsyncMock()) as load_latest:
                        rows, _ = await _history("^NDX", period)
                        self.assertEqual(rows, stored)
                        load_rows.assert_awaited_once_with(
                            "^NDX", start=tasks._period_start(period, today),
                        )
                        load_latest.assert_not_awaited()

    async def test_max_history_does_not_treat_partial_database_as_complete(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        stored = [
            {"date": (today - timedelta(days=days)).isoformat()}
            for days in range(2600, -1, -1)
        ]
        full = [{"date": "2000-01-03"}, *stored]
        async with yahoo_response({}):
            with patch("app.tasks._is_live", return_value=False), \
                    patch.dict(tasks._final_dates, {"^NDX": today.isoformat()}, clear=True), \
                    patch("app.tasks.load_rows", AsyncMock(return_value=stored)), \
                    patch("app.tasks._fetch_yahoo", AsyncMock(return_value=(full, {}))) as fetch:
                rows, _ = await _history("^NDX", "max")
                fetch.assert_awaited_once_with("^NDX", "max", "1d")
                self.assertEqual(rows[0]["date"], "2000-01-03")

    async def test_max_history_does_not_reuse_legacy_partial_cache(self):
        stored = [{"date": "2016-01-04"}, {"date": "2026-11-04"}]
        full = [{"date": "2000-01-03"}, *stored]

        async def legacy_cache(key):
            return stored if key == "kline:^NDX:max" else None

        async with yahoo_response({}):
            with patch.object(tasks.cache, "get", AsyncMock(side_effect=legacy_cache)), \
                    patch("app.tasks._is_live", return_value=True), \
                    patch("app.tasks._fetch_yahoo", AsyncMock(return_value=(full, {}))) as fetch:
                rows, _ = await _history("^NDX", "max")
                fetch.assert_awaited_once_with("^NDX", "max", "1d")
                self.assertEqual(rows[0]["date"], "2000-01-03")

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