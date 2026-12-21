import asyncio
import unittest
from contextlib import asynccontextmanager
from datetime import date, datetime, timedelta, timezone
from functools import partial
from unittest.mock import AsyncMock, patch

import httpx

from app import tasks
from app.cache import MemoryCache, RedisCache
from app.index_profit import chain_profits, historical_members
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
    async def get_many(self, keys):
        return [None] * len(keys)

    async def get(self, key):
        return None

    async def set(self, key, value, ttl):
        return None


@asynccontextmanager
async def yahoo_response(payload, status=200):
    requests = []

    def respond(request):
        requests.append(request)
        if callable(payload):
            return payload(request)
        return httpx.Response(status, json=payload)

    client_factory = partial(httpx.AsyncClient, transport=httpx.MockTransport(respond))
    # 隔离 Redis 与数据库：缓存恒未命中、数据库为空
    with patch("app.tasks.httpx.AsyncClient", client_factory), \
            patch("app.tasks.cache", NullCache()), \
            patch("app.tasks._expected_data_date", return_value=None), \
            patch("app.tasks.load_rows", AsyncMock(return_value=[])), \
            patch("app.tasks.load_latest", AsyncMock(return_value=[])), \
            patch("app.tasks.upsert_rows", AsyncMock()):
        tasks.init_http()
        try:
            yield requests
        finally:
            await tasks.close_http()


class IndexProfitTests(unittest.IsolatedAsyncioTestCase):
    def test_year_end_membership_excludes_future_changes_and_duplicate_share_classes(self):
        data = ('date,tickers\n2023-12-15,"AAA,GOOG,GOOGL"\n'
                '2024-01-02,"BBB,GOOG,GOOGL"\n2025-01-01,"CCC,GOOGL"\n')
        self.assertEqual(historical_members(data, range(2023, 2026), 2),
                         {2023: {"AAA", "GOOGL"}, 2024: {"BBB", "GOOGL"}})

    def test_reconstituted_basket_uses_same_companies_in_both_years(self):
        reports = {
            "A": {"values": {"2022": 100, "2023": 110, "2024": 120}, "currency": "USD"},
            "B": {"values": {"2022": -10, "2023": -2}, "currency": "USD"},
            "C": {"values": {"2023": 20, "2024": 60}, "currency": "EUR"},
        }
        rates = {2023: {"EUR": 2, "USD": 1}, 2024: {"EUR": 1, "USD": 1}}
        points, gaps = chain_profits([2023, 2024], {2023: {"A", "B"}, 2024: {"A", "C"}},
                                     reports, rates, "USD")
        self.assertFalse(gaps)
        self.assertEqual(points[0], {"year": 2022, "profit": 1})
        self.assertAlmostEqual(points[1]["profit"], 108 / 90)
        self.assertAlmostEqual(points[2]["profit"], (108 / 90) * (180 / 120))

    def test_missing_pairs_break_chain_instead_of_dropping_unavailable_members(self):
        reports = {"A": {"values": {"2021": 10, "2022": 20, "2023": 20, "2024": 25}, "currency": "USD"}}
        points, gaps = chain_profits(range(2022, 2026), {2022: {"A"}, 2023: {"A", "B"}, 2024: {"A"}},
                                     reports, {}, "USD")
        self.assertEqual(points[0], {"year": 2023, "profit": 1})
        self.assertEqual(points[-1]["profit"], 1.25)
        self.assertEqual(gaps[0]["missing"], ["B"])
        self.assertIn("名单", gaps[-1]["reason"])

    async def test_profit_history_starts_at_first_snapshot_and_fills_older_fiscal_years(self):
        def respond(request):
            if request.url.host == "raw.githubusercontent.com":
                return httpx.Response(200, text="date,tickers\n2017-01-01,AAA\n2026-01-01,AAA\n")
            if request.url.host == "www.sec.gov":
                return httpx.Response(200, json={"0": {"ticker": "AAA", "cik_str": 123}})
            facts = [{"form": "10-K", "start": f"{y-1}-10-01", "end": f"{y}-09-30",
                      "filed": f"{y}-11-01", "val": y - 2015} for y in range(2016, 2026)]
            facts.append({**facts[0], "start": "2016-07-01", "val": 900})
            return httpx.Response(200, json={"units": {"USD": facts}})

        fetch = AsyncMock(return_value={"currency": "USD", "values": {"2025": 20}})
        async with yahoo_response(respond):
            with patch.dict("app.index_profit.CHANGES", {"^NDX": ("nasdaq100", 1)}):
                result = await tasks.build_index_profit(tasks._client, "^NDX", 2025, fetch)
        self.assertFalse(result["gaps"])
        self.assertEqual([p["year"] for p in result["points"]], list(range(2016, 2026)))
        self.assertAlmostEqual(result["points"][-1]["profit"], 20)
        self.assertTrue(result["sec"])

    async def test_sec_denial_keeps_available_profit_pairs(self):
        def respond(request):
            if request.url.host == "raw.githubusercontent.com":
                return httpx.Response(200, text="date,tickers\n2024-01-01,EA\n2026-01-01,EA\n")
            self.assertEqual(request.url.host, "www.sec.gov")
            return httpx.Response(403)

        fetch = AsyncMock(return_value={"currency": "USD", "values": {"2024": 10, "2025": 12}})
        async with yahoo_response(respond):
            with patch.dict("app.index_profit.CHANGES", {"^NDX": ("nasdaq100", 1)}):
                result = await tasks.build_index_profit(tasks._client, "^NDX", 2025, fetch)
        self.assertIn("SEC", result["warning"])
        self.assertEqual(result["points"][-1]["profit"], 1.2)
        self.assertEqual(result["gaps"][0]["missing"], ["EA"])

    async def test_unsupported_index_reports_missing_archive_without_falling_back_to_pe(self):
        async with yahoo_response({}) as requests:
            self.assertIsNone(await tasks.get_index_profit("^N225", cached_only=True))
            result = await tasks.get_index_profit("^N225")
        self.assertEqual(requests, [])
        self.assertEqual(result["points"], [])
        self.assertIn("历史年末成分名单", result["gaps"][0]["reason"])


class ValuationTests(unittest.IsolatedAsyncioTestCase):
    async def test_chinese_bond_history_orders_pages_and_reuses_market_cache(self):
        def respond(request):
            page = int(request.url.params["pageNumber"])
            return httpx.Response(200, json={"result": {"pages": 2, "data": [{
                "SOLAR_DATE": f"2025-01-0{4-page} 00:00:00", "EMM00166466": page + 0.25,
            }]}})

        async with yahoo_response(respond) as requests:
            with patch("app.tasks.cache", MemoryCache()):
                first = await tasks.get_bond_history("000922.CSI")
                second = await tasks.get_bond_history("000015.SH")
        self.assertEqual(len(requests), 2)
        self.assertEqual(first, second)
        self.assertEqual(first["series"], [{"date": "2025-01-02", "value": 2.25},
                                           {"date": "2025-01-03", "value": 1.25}])

    async def test_oecd_monthly_rate_dated_at_period_end(self):
        csv = "REF_AREA,TIME_PERIOD,OBS_VALUE\nJPN,2024-02,-0.12\nKOR,2024-02,3\n"
        async with yahoo_response(lambda req: httpx.Response(200, text=csv)):
            result = await tasks.get_bond_history("^N225")
        self.assertTrue(result["monthly"])
        self.assertEqual(result["series"], [{"date": "2024-02-29", "value": -0.12}])

    async def test_annual_earnings_use_december_only_and_cache_results(self):
        html = "detailPE_data = [[Date.UTC(2024, 10, 1),30],[Date.UTC(2024, 11, 1),22.5],];"
        async with yahoo_response(lambda req: httpx.Response(200, text=html)) as requests:
            with patch("app.tasks.cache", MemoryCache()):
                results = await asyncio.gather(*(tasks.get_annual_earnings("^NDX") for _ in range(2)))
                self.assertEqual(results[0], await tasks.get_annual_earnings("^NDX"))
        self.assertEqual(len(requests), 1)
        self.assertEqual(results[0]["values"], {"2024": 22.5})
        self.assertEqual(results[0]["peHistory"], {"2024-11": 30, "2024-12": 22.5})
        self.assertEqual(results[0]["kind"], "pe")

    async def test_financials_match_fiscal_years_and_reject_misaligned_columns(self):
        periods = 'overviewPeriods:{datekey:[],fiscalYear:["2025","2024","2023"]}'
        html = 'netinccmn:[-3,null,12],' + periods
        async with yahoo_response(lambda req: httpx.Response(200, text=html)):
            result = await tasks.get_annual_earnings("AAPL")
        self.assertEqual(result["values"], {"2025": -3, "2023": 12})
        with self.assertRaises(ValueError):
            tasks._annual_income("netinccmn:[1]," + periods)

    def test_financial_pe_aligns_dates_and_skips_loss_years(self):
        html = ('data:{pe:[25.5,null,-4],peForward:[22,23,24]},'
                'ttm:{datekey:"2026-12-21",pe:27.2,peForward:25},'
                'overviewPeriods:{datekey:["2026-09-26","2025-09-27","2024-09-28"]}')
        self.assertEqual(tasks._financial_pe(html), {"2026-09-26": 25.5, "2026-12-21": 27.2})

    async def test_concurrent_us_valuations_share_one_bond_request(self):
        def respond(request):
            if request.url.host == "tradingeconomics.com":
                return httpx.Response(200, text='{"last":4.1,"type":"Bond","name":"US 10Y"}')
            return httpx.Response(200, text="<td>PE Ratio</td><td>30</td>")

        async with yahoo_response(respond) as requests:
            results = await asyncio.gather(*(tasks.get_valuation(s) for s in ["AAPL", "MSFT", "AAPL"]))
        self.assertEqual(len(requests), 3)
        self.assertEqual([result["yield10y"] for result in results], [4.1] * 3)

    async def test_index_uses_matching_etf_and_local_bond(self):
        def respond(request):
            if request.url.path == "/quote/tyo/1321/":
                return httpx.Response(200, text='<td>PE Ratio</td><td class="value">20.46</td>')
            self.assertEqual(request.url.path, "/japan/government-bond-yield")
            return httpx.Response(200, text='{"last":2.699,"type":"Bond","name":"Japan 10Y"}')

        async with yahoo_response(respond):
            self.assertEqual(await tasks.get_valuation("^N225"), {
                "pe": 20.46, "proxy": "1321", "market": "japan", "yield10y": 2.699,
            })

    async def test_missing_yield_preserves_stock_pe(self):
        def respond(request):
            if request.url.path == "/stocks/aapl/":
                return httpx.Response(200, text="<td>PE Ratio</td><td>30</td>")
            return httpx.Response(503)

        async with yahoo_response(respond):
            with self.assertLogs("app.tasks", "WARNING"):
                result = await tasks.get_valuation("AAPL")
        self.assertEqual(result["pe"], 30)
        self.assertIsNone(result["proxy"])
        self.assertIsNone(result["yield10y"])


class DividendIndexTests(unittest.IsolatedAsyncioTestCase):
    async def test_pe_uses_only_valid_trailing_ten_year_observations(self):
        points = [("20140102", 1), ("20150102", 9), ("20160104", None),
                  ("20200102", -1), ("20240102", 5), ("20240103", 5)]
        async with yahoo_response({"code": "200", "data": [
            {"indexCode": "H30269", "tradeDate": day, "peg": pe}
            for day, pe in reversed(points)
        ]}):
            result = await tasks.get_csi_pe("H30269.CSI")
        self.assertEqual(len(result), 4)
        self.assertEqual(result["2024-01-02"], {"pe": 5, "percentile": 50})
        self.assertAlmostEqual(result["2024-01-03"]["percentile"], 200 / 3)

    async def test_chart_and_watchlist_use_csi_daily_bars(self):
        def respond(request):
            params = request.url.params
            bar = {"indexCode": params["indexCode"], "open": 10, "high": 12, "low": 9,
                   "close": 11, "tradingVol": 4572523330}
            return httpx.Response(200, json={"code": "200", "data": [
                {**bar, "tradeDate": params["startDate"]},
                {**bar, "tradeDate": params["endDate"]},
            ]})

        symbols = ["000922.CSI", "H30269.CSI", "000015.SH"]
        async with yahoo_response(respond) as requests:
            snapshot = await tasks.get_stock_snapshot("H30269.CSI", "max")
            quotes = await tasks.get_quotes_batch(symbols)
        self.assertEqual(snapshot["count"], 1)
        self.assertEqual(snapshot["source"], "中证指数")
        self.assertEqual(set(quotes), set(symbols))
        self.assertEqual(quotes["000922.CSI"][-1]["volume"], 4572523330)
        self.assertCountEqual([r.url.params["indexCode"] for r in requests],
                              ["H30269", "000922", "H30269", "000015"])

    async def test_incomplete_index_bar_is_reported_not_fabricated(self):
        bar = {"indexCode": "H30269", "open": 10, "high": 12, "low": 9, "close": 11, "tradingVol": 20}
        async with yahoo_response({"code": "200", "data": [
            {**bar, "tradeDate": "20160614", "open": None, "high": None, "low": None},
            {**bar, "tradeDate": "20180619"},
        ]}):
            snapshot = await tasks.get_stock_snapshot("H30269.CSI", "max")
        self.assertEqual(snapshot["count"], 1)
        self.assertIn("2016-06-14", snapshot["warning"])


class FundNavTests(unittest.IsolatedAsyncioTestCase):
    async def test_official_performance_keeps_percentages_and_missing_benchmark_dates(self):
        data = {
            "jzzscode": "000300.SH",
            "thisfundlist": [{"fdate": "20261218", "upratio": "11.20"}],
            "brList": [{"fdate": "20251218", "upratio": ""}, {"fdate": "20261218", "upratio": "7.80"}],
            "jzlist": [{"fdate": "20261218", "upratio": "-12.35"}],
            "maxDrawdown": "9.88", "maxDrawdownDay": "70",
        }
        async with yahoo_response({"code": "ETS-5BP00000", "data": data}) as requests:
            result = await tasks.get_fund_performance("1y", None, None)
            await tasks.get_fund_performance("1y", date(2026, 12, 1), date(2026, 12, 18))
        self.assertEqual(requests[0].content, b"fundCode=008163&months=5")
        self.assertEqual(requests[1].content, b"fundCode=008163&startDate=20261201&endDate=20261218")
        self.assertEqual(result["fund"][-1]["value"], 11.2)
        self.assertEqual(result["benchmark"], [{"time": "2026-12-18", "value": 7.8}])
        self.assertEqual(result["csi300"][-1]["value"], -12.35)

    async def test_performance_rejects_partial_ranges_and_provider_errors(self):
        async with yahoo_response({"code": "error"}) as requests:
            with self.assertRaises(ValueError):
                await tasks.get_fund_performance("1y", date(2026, 12, 1), None)
            with self.assertRaises(RuntimeError):
                await tasks.get_fund_performance("max", None, None)
        self.assertEqual(len(requests), 1)

    async def test_fund_history_and_quotes_use_shanghai_nav_dates(self):
        text = ('var Data_netWorthTrend = [{"x":1579536000000,"y":1.0},'
                '{"x":1579708800000,"y":1.0002}];')
        async with yahoo_response(lambda _: httpx.Response(200, text=text)) as requests:
            snapshot = await tasks.get_stock_snapshot("008163", "max")
            quotes = await tasks.get_quotes_batch(["008163"], "1d")
        self.assertEqual([str(req.url) for req in requests], [tasks.FUND_URL] * 2)
        self.assertEqual(snapshot["source"], "天天基金")
        self.assertEqual([row["date"] for row in snapshot["data"]], ["2020-01-21", "2020-01-23"])
        self.assertEqual(len(quotes["008163"]), 1)
        self.assertEqual(quotes["008163"][0]["close"], 1.0002)

    async def test_fund_rejects_hourly_and_invalid_nav(self):
        async with yahoo_response(lambda _: httpx.Response(200, text="var Data_netWorthTrend = [];")):
            with self.assertRaises(ValueError):
                await _history("008163", "1mo", "1h")
            with self.assertRaisesRegex(RuntimeError, "天天基金"):
                await _history("008163", "1mo")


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

    async def test_closed_market_cache_is_bounded_to_one_minute(self):
        async with yahoo_response(yahoo_payload()):
            with patch("app.tasks._is_live", return_value=False), \
                    patch.object(tasks.cache, "set", AsyncMock()) as cache_set:
                await _history("^NDX", "5d")
                self.assertEqual(cache_set.await_args.args[-1], 60)

    def test_calendar_handles_holidays_early_closes_and_feed_delay(self):
        for moment, expected in (
            ("2026-11-06T12:35:00+00:00", "2026-11-05"),
            ("2026-11-06T14:40:00+00:00", "2026-11-05"),
            ("2026-11-06T15:00:00+00:00", "2026-11-06"),
            ("2026-11-26T17:00:00+00:00", "2026-11-25"),
            ("2026-11-28T17:00:00+00:00", "2026-11-27"),
        ):
            with self.subTest(moment=moment):
                self.assertEqual(tasks._expected_data_date("^NDX", datetime.fromisoformat(moment)), expected)
        self.assertTrue(tasks._market_open(datetime.fromisoformat("2026-11-27T18:10:00+00:00")))
        self.assertFalse(tasks._market_open(datetime.fromisoformat("2026-11-27T18:21:00+00:00")))
        self.assertFalse(tasks._market_open(datetime.fromisoformat("2026-11-26T17:00:00+00:00")))
        self.assertIsNone(tasks._expected_data_date("^N225"))

    async def test_cache_retains_provider_market_timestamp(self):
        async with yahoo_response(yahoo_payload()) as requests:
            with patch("app.tasks.cache", MemoryCache()), \
                    patch("app.tasks._is_live", return_value=False):
                first = await _history("^NDX", "5d")
                second = await _history("^NDX", "5d")
        self.assertEqual(first, second)
        self.assertEqual(second[1]["regularMarketTime"], 1717507800)
        self.assertEqual(len(requests), 1)

    async def test_opening_market_revalidates_closed_market_cache(self):
        stored = [{"date": "2026-11-04", "close": 28437.17}]
        fresh = [{"date": "2026-11-05", "close": 26629.81}]
        entry = tasks._market_cache_entry(stored, {}, False)
        async with yahoo_response({}):
            with patch.object(tasks.cache, "get", AsyncMock(return_value=entry)), \
                    patch("app.tasks._is_live", return_value=True), \
                    patch("app.tasks._fetch_yahoo", AsyncMock(return_value=(fresh, {}))) as fetch:
                rows, _ = await _history("^NDX", "5d")
        self.assertEqual(rows, fresh)
        fetch.assert_awaited_once()

    async def test_long_range_cache_cannot_keep_old_quotes_for_hours(self):
        stored = [{"date": "2026-11-04", "close": 28437.17}]
        fresh = [{"date": "2026-11-05", "close": 26629.81}]
        entry = tasks._market_cache_entry(stored, {}, False)
        entry["fetched_at"] -= 61
        async with yahoo_response({}):
            with patch.object(tasks.cache, "get", AsyncMock(return_value=entry)), \
                    patch("app.tasks._is_live", return_value=False), \
                    patch("app.tasks._fetch_yahoo", AsyncMock(return_value=(fresh, {}))) as fetch:
                rows, _ = await _history("^NDX", "20y")
        self.assertEqual(rows, fresh)
        fetch.assert_awaited_once()

    async def test_history_revalidates_legacy_cache_without_timestamp(self):
        stored = [{"date": "2026-11-04", "close": 28437.17}]
        fresh = [{"date": "2026-11-05", "close": 26629.81}]
        async with yahoo_response({}):
            with patch.object(tasks.cache, "get", AsyncMock(return_value=stored)), \
                    patch("app.tasks._is_live", return_value=True), \
                    patch("app.tasks._fetch_yahoo", AsyncMock(return_value=(fresh, {}))) as fetch:
                rows, _ = await _history("^NDX", "5d")

        fetch.assert_awaited_once_with("^NDX", "5d", "1d")
        self.assertEqual(rows, fresh)

    async def test_primary_failure_uses_same_symbol_on_backup_host(self):
        def response(request):
            if request.url.host == "query1.finance.yahoo.com":
                return httpx.Response(503, json={})
            return httpx.Response(200, json=yahoo_payload())

        async with yahoo_response(response) as requests:
            rows, _ = await _history("^NDX", "5d")
        self.assertEqual(rows[-1]["close"], 109)
        self.assertEqual([request.url.host for request in requests], ["query1.finance.yahoo.com", "query2.finance.yahoo.com"])
        self.assertEqual(requests[0].url.path, requests[1].url.path)

    async def test_concurrent_history_requests_share_one_provider_fetch(self):
        started = asyncio.Event()
        release = asyncio.Event()

        async def fetch_rows(*args):
            started.set()
            await release.wait()
            return [{"date": "2026-11-05", "close": 26629.81}], {}

        async with yahoo_response({}):
            with patch("app.tasks._fetch_yahoo", AsyncMock(side_effect=fetch_rows)) as fetch:
                first = asyncio.create_task(_history("^NDX", "5d"))
                await started.wait()
                second = asyncio.create_task(_history("^NDX", "5d"))
                release.set()
                responses = await asyncio.gather(first, second)
        self.assertEqual(responses[0], responses[1])
        self.assertEqual(fetch.await_count, 1)

    async def test_failed_provider_is_not_hammered_on_each_poll(self):
        stored = [{"date": "2026-11-04", "close": 28437.17}]
        async with yahoo_response({}, status=503) as requests:
            with patch("app.tasks.load_latest", AsyncMock(return_value=stored)):
                first = await _history("^NDX", "5d")
                second = await _history("^NDX", "5d")
        self.assertEqual(first[0], second[0])
        self.assertEqual(len(requests), 2)
        self.assertTrue(second[1]["database_fallback"])
        self.assertGreater(second[1]["retry_after"], 0)

    async def test_provider_timeout_falls_back_to_database(self):
        stored = [{"date": "2026-11-04", "close": 28437.17}]

        async def hang(*args, **kwargs):
            await asyncio.sleep(10)

        async with yahoo_response({}):
            with patch("app.tasks._fetch_yahoo", hang), \
                    patch("app.tasks.load_latest", AsyncMock(return_value=stored)):
                original = asyncio.wait_for
                with patch(
                    "app.tasks.asyncio.wait_for",
                    lambda aw, timeout: original(aw, min(timeout, 0.01)),
                ):
                    rows, metadata = await _history("^NDX", "5d")
        self.assertEqual(rows, stored)
        self.assertTrue(metadata["database_fallback"])
        self.assertEqual(metadata["failure_reason"], "Yahoo Finance 请求超时")

    async def test_pool_timeout_recreates_http_client_and_recovers(self):
        broken_closed = False

        class BrokenClient:
            async def get(self, *args, **kwargs):
                raise httpx.PoolTimeout("")

            async def aclose(self):
                nonlocal broken_closed
                broken_closed = True

        fresh_client = httpx.AsyncClient(
            transport=httpx.MockTransport(
                lambda request: httpx.Response(200, json=yahoo_payload())
            )
        )
        try:
            async with yahoo_response({}):
                with patch("app.tasks._client", BrokenClient()), \
                        patch("app.tasks._create_http_client", return_value=fresh_client), \
                        patch("app.tasks.cache", MemoryCache()), \
                        patch("app.tasks.upsert_rows", AsyncMock()), \
                        patch("app.tasks._freshness_warning", return_value=None):
                    rows, _ = await _history("^NDX", "5d")
            self.assertTrue(broken_closed)
            self.assertEqual(rows[-1]["close"], 109.0)
        finally:
            await fresh_client.aclose()

    async def test_empty_httpx_error_records_exception_name(self):
        stored = [{"date": "2026-11-04", "close": 28437.17}]
        async with yahoo_response({}):
            with patch("app.tasks._fetch_yahoo", AsyncMock(side_effect=httpx.ConnectTimeout(""))), \
                    patch("app.tasks.load_latest", AsyncMock(return_value=stored)):
                rows, metadata = await _history("^NDX", "5d")
        self.assertEqual(rows, stored)
        self.assertEqual(metadata["failure_reason"], "ConnectTimeout")

    async def test_force_refresh_bypasses_healthy_cache(self):
        async with yahoo_response(yahoo_payload()) as requests:
            with patch("app.tasks.cache", MemoryCache()), \
                    patch("app.tasks._is_live", return_value=False):
                await _history("^NDX", "5d")
                await _history("^NDX", "5d", force_refresh=True)
        self.assertEqual(len(requests), 2)

    async def test_database_write_failure_does_not_discard_fresh_quote(self):
        async with yahoo_response(yahoo_payload()):
            with patch("app.tasks.upsert_rows", AsyncMock(side_effect=RuntimeError("database unavailable"))):
                rows, metadata = await _history("^NDX", "5d")
        self.assertEqual(rows[-1]["close"], 109)
        self.assertIn("persistence_warning", metadata)

    async def test_rate_limit_honors_retry_after_without_switching_hosts(self):
        def response(request):
            return httpx.Response(429, json={}, headers={"Retry-After": "120"})

        async with yahoo_response(response) as requests:
            with self.assertRaisesRegex(RuntimeError, "429"):
                await _history("^NDX", "5d")
            with self.assertRaisesRegex(RuntimeError, "429"):
                await _history("AAPL", "5d")
            self.assertGreater(tasks._provider_retry_at - tasks.monotonic(), 110)
        self.assertEqual(len(requests), 1)

    async def test_successful_but_stale_provider_response_is_not_cached_or_written(self):
        stored = [{"date": "2024-06-05", "close": 200}]
        async with yahoo_response(yahoo_payload()) as requests:
            with patch("app.tasks._expected_data_date", return_value="2024-06-05"), \
                    patch("app.tasks._market_open", return_value=False), \
                    patch("app.tasks.load_latest", AsyncMock(return_value=stored)), \
                    patch("app.tasks.upsert_rows", AsyncMock()) as write, \
                    patch.object(tasks.cache, "set", AsyncMock()) as cache_set:
                snapshot = await tasks.get_stock_snapshot("^NDX", "5d")
        self.assertEqual(snapshot["data_date"], "2024-06-05")
        self.assertTrue(snapshot["is_fallback"])
        self.assertTrue(snapshot["is_stale"])
        self.assertEqual(snapshot["expected_date"], "2024-06-05")
        self.assertEqual(len(requests), 2)
        write.assert_not_awaited()
        cache_set.assert_not_awaited()

    async def test_stale_primary_response_is_replaced_by_fresh_backup(self):
        fresh = yahoo_payload()
        instrument = fresh["chart"]["result"][0]
        instrument["timestamp"] = [value + 86400 for value in instrument["timestamp"]]
        instrument["meta"]["regularMarketTime"] += 86400

        def response(request):
            return httpx.Response(200, json=yahoo_payload() if request.url.host.startswith("query1") else fresh)

        async with yahoo_response(response) as requests:
            with patch("app.tasks._expected_data_date", return_value="2024-06-05"), \
                    patch("app.tasks._market_open", return_value=False):
                snapshot = await tasks.get_stock_snapshot("^NDX", "5d")
        self.assertEqual(snapshot["data_date"], "2024-06-05")
        self.assertFalse(snapshot["is_stale"])
        self.assertIsNone(snapshot["warning"])
        self.assertEqual(len(requests), 2)

    async def test_late_old_response_cannot_overwrite_known_newer_bar(self):
        fresh = [{"date": "2026-11-05", "close": 200}]
        old = [{"date": "2026-11-05", "close": 100}]
        async with yahoo_response({}):
            with patch("app.tasks._fetch_yahoo", AsyncMock(side_effect=[
                (fresh, {"regularMarketTime": 200}),
                (old, {"regularMarketTime": 100}),
                (old, {"regularMarketTime": 100}),
            ])), patch("app.tasks.upsert_rows", AsyncMock()) as write:
                await _history("^NDX", "5d")
                rows, metadata = await _history("^NDX", "5d", force_refresh=True)
        self.assertEqual(rows[-1]["close"], 200)
        self.assertTrue(metadata["last_success_fallback"])
        self.assertEqual(write.await_count, 1)

    async def test_no_database_still_exposes_stale_provider_data_with_warning(self):
        async with yahoo_response(yahoo_payload()):
            with patch("app.tasks._expected_data_date", return_value="2024-06-05"), \
                    patch("app.tasks._market_open", return_value=False):
                snapshot = await tasks.get_stock_snapshot("^NDX", "5d")
        self.assertEqual(snapshot["data_date"], "2024-06-04")
        self.assertTrue(snapshot["is_stale"])
        self.assertIn("2024-06-05", snapshot["warning"])

    def test_intraday_freshness_checks_quote_time_not_request_time(self):
        rows = [{"date": "2026-11-06", "close": 100}]
        now = datetime.fromisoformat("2026-11-06T17:00:00+00:00")
        market_time = int((now - timedelta(minutes=25)).timestamp())
        self.assertIsNotNone(tasks._freshness_warning("^NDX", rows, {"regularMarketTime": market_time}, now))
        self.assertIsNone(tasks._freshness_warning("^NDX", rows, {"regularMarketTime": int(now.timestamp())}, now))

    def test_database_warning_does_not_hide_a_stale_quote(self):
        with patch("app.tasks._expected_data_date", return_value="2026-11-05"):
            status = tasks._data_status(
                [{"date": "2026-11-04", "close": 100}],
                {"persistence_warning": "database unavailable"},
                "^NDX",
            )
        self.assertTrue(status["is_stale"])
        self.assertIn("2026-11-05", status["warning"])

    async def test_quote_cache_preserves_freshness_and_ignores_legacy_arrays(self):
        rows = [{"date": "2026-11-05", "close": 100}]
        metadata = {"regularMarketTime": 1793908800}
        async with yahoo_response({}):
            with patch("app.tasks.cache", MemoryCache()), \
                    patch("app.tasks._is_live", return_value=False), \
                    patch("app.tasks._fetch_spark", AsyncMock(return_value={"^NDX": (rows, metadata)})) as fetch:
                await tasks.cache.set(tasks.quote_key("^NDX", "5d"), rows, 300)
                first = await tasks.get_quotes_batch(["^NDX"])
                second = await tasks.get_quotes_batch(["^NDX"])
        self.assertEqual(first, second)
        self.assertEqual(fetch.await_count, 1)
        self.assertEqual(second["^NDX"][-1]["source"], "Yahoo Finance")
        self.assertIsNotNone(second["^NDX"][-1]["market_time"])

    async def test_duplicate_quotes_use_one_ordered_redis_read(self):
        store = RedisCache("redis://localhost:6380")
        client = AsyncMock()
        store._client = client
        client.mget.return_value = [None, None]
        with patch("app.tasks.cache", store), \
                patch("app.tasks._fetch_spark", AsyncMock(return_value={})) as fetch, \
                patch("app.tasks._history", AsyncMock(return_value=None)):
            await tasks.get_quotes_batch(["MSFT", "AAPL", "MSFT"])
        client.mget.assert_awaited_once_with([tasks.quote_key(s, "5d") for s in ["MSFT", "AAPL"]])
        fetch.assert_awaited_once_with(["MSFT", "AAPL"], "5d")

    async def test_redis_reads_have_a_timeout(self):
        client = AsyncMock()
        with patch("redis.asyncio.from_url", return_value=client) as factory:
            store = RedisCache("redis://localhost:6380")
            await store.connect()
        self.assertEqual(factory.call_args.kwargs["socket_timeout"], 1)
        self.assertFalse(factory.call_args.kwargs["retry_on_timeout"])

    async def test_force_refresh_route_disables_http_cache_and_forwards_flag(self):
        from main import app
        from app.security import create_access_token

        snapshot = {"data": [{"date": "2026-11-05", "close": 26629.81}], "warning": None}
        with patch("app.routers.stocks.get_stock_snapshot", AsyncMock(return_value=snapshot)) as fetch:
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                response = await client.get(
                    "/api/stocks/%5ENDX?period=5d&refresh=true",
                    headers={"Authorization": "Bearer " + create_access_token("market-test")},
                )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers["Cache-Control"], "no-store")
        fetch.assert_awaited_once_with("^NDX", "5d", "1d", force_refresh=True)

    async def test_nas100_watchdog_is_registered_without_browser(self):
        import main

        with patch.object(main, "scheduler") as scheduler, \
                patch("app.database.init_db", AsyncMock()), \
                patch("app.database.close_db", AsyncMock()), \
                patch("app.database.ensure_default_user", AsyncMock()), \
                patch("app.cache.cache.connect", AsyncMock()), \
                patch("app.cache.cache.close", AsyncMock()), \
                patch("app.tasks.init_http"), \
                patch("app.tasks.close_http", AsyncMock()):
            async with main.lifespan(main.app):
                pass
        jobs = [call for call in scheduler.add_job.call_args_list if call.kwargs.get("id") == "nas100-freshness"]
        self.assertEqual(len(jobs), 1)
        self.assertEqual(jobs[0].kwargs["seconds"], 60)
        self.assertEqual(jobs[0].kwargs["max_instances"], 1)
        self.assertTrue(jobs[0].kwargs["coalesce"])
        full = [call for call in scheduler.add_job.call_args_list if call.kwargs.get("id") == "nas100-full-fetch"]
        self.assertEqual(len(full), 1)
        self.assertEqual(full[0].args[1], "interval")
        self.assertEqual(full[0].kwargs["minutes"], 30)
        self.assertEqual(full[0].kwargs["max_instances"], 1)

    async def test_nas100_watchdog_forces_revalidation_and_handles_failure(self):
        snapshot = {"warning": None, "data_date": "2026-11-05"}
        with patch("app.tasks.get_stock_snapshot", AsyncMock(return_value=snapshot)) as fetch:
            self.assertEqual(await tasks.refresh_nas100_snapshot(), snapshot)
        fetch.assert_awaited_once_with(tasks.settings.nas100_symbol, "5d", force_refresh=True)
        with patch("app.tasks.get_stock_snapshot", AsyncMock(side_effect=RuntimeError("temporarily unavailable"))):
            self.assertIsNone(await tasks.refresh_nas100_snapshot())

    async def test_closed_market_rechecks_prior_day_database_data(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        stored = [
            {"date": (today - timedelta(days=days)).isoformat(), "close": 28437.17}
            for days in (40, 5, 4, 3, 2)
        ]
        fresh = [*stored[1:], {
            "date": (today - timedelta(days=1)).isoformat(), "close": 26629.81,
        }]
        for period in ("5d", "1mo"):
            with self.subTest(period=period):
                with patch("app.tasks.cache", NullCache()), \
                        patch("app.tasks._is_live", return_value=False), \
                        patch("app.tasks._expected_data_date", return_value=fresh[-1]["date"]), \
                        patch("app.tasks.load_latest", AsyncMock(return_value=stored)), \
                        patch("app.tasks.load_rows", AsyncMock(return_value=stored)), \
                        patch("app.tasks._fetch_yahoo", AsyncMock(return_value=(fresh, {}))) as fetch, \
                        patch("app.tasks.upsert_rows", AsyncMock()):
                    rows, _ = await _history("^NDX", period)
                    fetch.assert_awaited_once_with("^NDX", period, "1d")
                    self.assertEqual(rows[-1], fresh[-1])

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

    async def test_added_long_periods_fetch_and_clip_daily_history(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        end = datetime(today.year, today.month, today.day, 14, 30, tzinfo=timezone.utc)
        for period, days in (("15y", 5490), ("25y", 9150), ("30y", 10980)):
            with self.subTest(period=period):
                payload = daily_payload(3)
                payload["chart"]["result"][0]["timestamp"] = [
                    int((end - timedelta(days=offset)).timestamp())
                    for offset in (days + 1, days, days - 1)
                ]
                async with yahoo_response(payload) as requests:
                    rows, _ = await _history("^NDX", period)
                self.assertEqual([row["date"] for row in rows], [
                    (today - timedelta(days=days)).isoformat(),
                    (today - timedelta(days=days - 1)).isoformat(),
                ])
                params = requests[0].url.params
                self.assertNotIn("range", params)
                self.assertEqual(int(params["period2"]) - int(params["period1"]), days * 86400)
                self.assertEqual(params["interval"], "1d")

    async def test_long_history_fallback_is_not_limited_to_ten_years(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        stored = [
            {"date": (today - timedelta(days=7300)).isoformat()},
            {"date": today.isoformat()},
        ]
        for period in ("15y", "20y", "25y", "30y", "max"):
            with self.subTest(period=period):
                async with yahoo_response({}, status=503):
                    with patch("app.tasks._is_live", return_value=True), \
                            patch("app.tasks.load_rows", AsyncMock(return_value=stored)) as load_rows, \
                            patch("app.tasks.load_latest", AsyncMock()) as load_latest:
                        rows, _ = await _history("^NDX", period)
                        self.assertEqual(rows, tasks._clip(stored, period))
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

    async def test_stock_snapshot_identifies_database_fallback(self):
        today = datetime.now(tasks.ZoneInfo("America/New_York")).date()
        stored = [{
            "date": (today - timedelta(days=2)).isoformat(), "close": 28437.17,
        }]
        async with yahoo_response({}, status=503):
            with patch("app.tasks._is_live", return_value=True), \
                    patch("app.tasks.load_latest", AsyncMock(return_value=stored)):
                snapshot = await tasks.get_stock_snapshot("^NDX", "5d")

        self.assertEqual(snapshot["data"], stored)
        self.assertEqual(snapshot["data_date"], stored[-1]["date"])
        self.assertEqual(snapshot["source"], "Database cache")
        self.assertTrue(snapshot["is_fallback"])
        self.assertIn(stored[-1]["date"], snapshot["warning"])
        self.assertIsNone(snapshot["market_time"])

    async def test_stock_snapshot_reports_provider_provenance(self):
        async with yahoo_response(yahoo_payload()):
            snapshot = await tasks.get_stock_snapshot("^NDX", "5d")

        self.assertEqual(snapshot["data_date"], "2024-06-04")
        self.assertEqual(snapshot["source"], "Yahoo Finance")
        self.assertFalse(snapshot["is_fallback"])
        self.assertIsNone(snapshot["warning"])
        self.assertEqual(snapshot["market_time"], "2024-06-04T13:30:00+00:00")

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

    async def test_spark_retains_zero_and_negative_treasury_yields(self):
        ts1 = int(datetime(2020, 3, 25, 14, 30, tzinfo=timezone.utc).timestamp())
        ts2 = int(datetime(2020, 3, 26, 14, 30, tzinfo=timezone.utc).timestamp())
        payload = {
            "spark": {
                "result": [
                    {
                        "symbol": "^IRX",
                        "response": [{
                            "meta": {"exchangeTimezoneName": "America/New_York", "dataGranularity": "1d"},
                            "timestamp": [ts1, ts2],
                            "indicators": {"quote": [{"close": [0.0, -0.05]}]},
                        }],
                    },
                    {
                        "symbol": "AAPL",
                        "response": [{
                            "meta": {"exchangeTimezoneName": "America/New_York", "dataGranularity": "1d"},
                            "timestamp": [ts1, ts2],
                            "indicators": {"quote": [{"close": [0.0, 150.0]}]},
                        }],
                    },
                ],
            },
        }
        async with yahoo_response(payload):
            result = await tasks._fetch_spark(["^IRX", "AAPL"], "5d")
        self.assertEqual([row["close"] for row in result["^IRX"][0]], [0.0, -0.05])
        self.assertEqual([row["close"] for row in result["AAPL"][0]], [150.0])

    async def test_redis_cache_reconnects_after_cooldown(self):
        broken = AsyncMock()
        broken.get.side_effect = RuntimeError("connection lost")
        healthy = AsyncMock()
        healthy.get.return_value = '"recovered"'
        with patch("redis.asyncio.from_url", side_effect=[broken, healthy]) as factory:
            store = RedisCache("redis://localhost:6380")
            await store.connect()
            self.assertTrue(store.available)
            self.assertIsNone(await store.get("k"))
            self.assertFalse(store.available)
            store._retry_at = 0.001
            self.assertEqual(await store.get("k"), "recovered")
            self.assertTrue(store.available)
            self.assertEqual(factory.call_count, 2)

    async def test_legacy_sqlite_migration_and_user_isolation(self):
        import sqlite3
        import tempfile
        import os
        from app import database

        fd, path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        try:
            conn = sqlite3.connect(path)
            conn.executescript(
                """
                CREATE TABLE users (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    username VARCHAR(64) NOT NULL UNIQUE,
                    password_hash VARCHAR(255) NOT NULL,
                    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );
                INSERT INTO users (username, password_hash) VALUES ('alice', 's$h');
                CREATE TABLE bills (
                    month VARCHAR(7) PRIMARY KEY,
                    data JSON NOT NULL,
                    source_name VARCHAR(255),
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
                );
                INSERT INTO bills (month, data, source_name) VALUES ('2026-09', '{"expense": 100}', 'old.png');
                CREATE TABLE bill_days (
                    day VARCHAR(10) PRIMARY KEY,
                    expense NUMERIC(24,10) NOT NULL,
                    income NUMERIC(24,10) NOT NULL
                );
                INSERT INTO bill_days (day, expense, income) VALUES ('2026-09-01', 20, 0);
                CREATE TABLE strategies (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    symbol VARCHAR(16) NOT NULL,
                    period VARCHAR(8) NOT NULL,
                    name VARCHAR(64) NOT NULL,
                    description VARCHAR(255),
                    total_return NUMERIC(24,10),
                    profit NUMERIC(24,10),
                    latest_type VARCHAR(16),
                    latest_text VARCHAR(255),
                    buys JSON NOT NULL,
                    sells JSON NOT NULL,
                    stats JSON NOT NULL,
                    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
                    CONSTRAINT uk_strategy UNIQUE (symbol, period, name)
                );
                INSERT INTO strategies (symbol, period, name, buys, sells, stats)
                VALUES ('^NDX', '1y', 'S1', '[]', '[]', '[]');
                """
            )
            conn.close()

            url = f"sqlite+aiosqlite:///{path}"
            prev_engine, prev_session, prev_dialect = database.engine, database.Session, database.dialect
            with patch.object(database.settings, "database_url", url), \
                    patch.object(database.settings, "mysql_url", ""):
                await database.init_db()
                try:
                    # 存量数据归属首个用户 alice，对 bob 不可见
                    self.assertEqual(len(await database.load_bills("alice")), 1)
                    self.assertEqual(await database.load_bills("bob"), [])
                    self.assertEqual(len(await database.load_strategies("alice", "^NDX", "1y")), 1)
                    self.assertEqual(await database.load_strategies("bob", "^NDX", "1y"), [])

                    # bob 保存同名月份和 >50 个策略互不干扰
                    await database.save_bill("bob", "2026-09", {"expense": 999}, "bob.png")
                    await database.save_bill_days("bob", [{"day": "2026-09-01", "expense": 50, "income": 0}])
                    many = [{"name": f"Strat-{i}", "buys": [], "sells": [], "stats": []} for i in range(60)]
                    await database.save_strategies("bob", "^NDX", "1y", many)
                    self.assertEqual((await database.load_bills("alice"))[0]["data"]["expense"], 100)
                    self.assertEqual((await database.load_bills("bob"))[0]["data"]["expense"], 999)
                    self.assertEqual(len(await database.load_strategies("bob", "^NDX", "1y")), 60)

                    # 删除月度账单同步清理当月每日明细，不影响其他用户
                    await database.delete_bill("bob", "2026-09")
                    self.assertEqual(await database.load_bill_days("bob"), [])
                    self.assertEqual(len(await database.load_bill_days("alice")), 1)
                finally:
                    await database.close_db()
                    database.engine, database.Session, database.dialect = prev_engine, prev_session, prev_dialect
        finally:
            if os.path.exists(path):
                os.remove(path)

    async def test_auth_enforces_password_length_and_rate_limit(self):
        from main import app
        from app.routers import auth as auth_router

        auth_router._rate_buckets.clear()
        memory = MemoryCache()
        await memory.set("captcha:cid1", "ABCD", 300)
        with patch.object(auth_router, "cache", memory), \
                patch.object(auth_router.settings, "allow_register", True):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client:
                short_resp = await client.post("/api/auth/register", json={
                    "username": "newuser1",
                    "password": "123456",  # 6 位不足 8 位
                    "captcha_id": "cid1",
                    "captcha_code": "ABCD",
                })
                self.assertEqual(short_resp.status_code, 400)
                self.assertIn("8 位", short_resp.json()["detail"])

                for _ in range(auth_router.AUTH_LIMIT_PER_MIN):
                    await client.post("/api/auth/login", json={
                        "username": "nobody",
                        "password": "wrongpassword",
                        "captcha_id": "expired",
                        "captcha_code": "XXXX",
                    })
                limited = await client.post("/api/auth/login", json={
                    "username": "nobody",
                    "password": "wrongpassword",
                    "captcha_id": "expired",
                    "captcha_code": "XXXX",
                })
                self.assertEqual(limited.status_code, 429)
        auth_router._rate_buckets.clear()

    def test_symbol_validation(self):
        for symbol in ("^NDX", "^HSI", "AAPL", "600519.SS", "BTC-USD", "GBPUSD=X", "CL=F", "PEPE24478-USD"):
            self.assertTrue(_valid_symbol(symbol), symbol)
        for symbol in ("../INVALID", "^", "", "A" * 17, "AAPL MSFT", "^^NDX"):
            self.assertFalse(_valid_symbol(symbol), symbol)

    async def test_fed_rates_parses_single_target_and_range_and_caches(self):
        from app import treasury

        csv_sample = (
            "observation_date,DFEDTARU,DFEDTARL,DFEDTAR,DFF\n"
            "2008-12-15,,,1.0000,0.18\n"
            "2008-12-16,0.25,0.00,,0.17\n"
            "2026-12-01,4.00,3.75,,3.88\n"
            "2026-12-02,4.00,3.75,,\n"
        )
        parsed = treasury._parse_fed_csv(csv_sample, "2008-12-15")
        self.assertEqual(len(parsed["series"]), 4)
        self.assertEqual(parsed["series"][0]["value"], 1.0)
        self.assertEqual(parsed["series"][0]["lower"], 1.0)
        self.assertEqual(parsed["series"][1]["lower"], 0.0)
        self.assertEqual(parsed["series"][1]["upper"], 0.25)
        self.assertEqual(parsed["current"]["value"], 4.0)
        self.assertEqual(parsed["current"]["effective"], 3.88)
        self.assertEqual(parsed["current"]["effective_date"], "2026-12-01")

        treasury._fed_cache = {"at": 0.0, "data": None}
        with patch.object(treasury, "_download_fed_rates", AsyncMock(return_value=parsed)) as downloader:
            first = await treasury.get_fed_rates()
            second = await treasury.get_fed_rates()
        self.assertEqual(first, second)
        self.assertEqual(downloader.await_count, 1)


if __name__ == "__main__":
    unittest.main()