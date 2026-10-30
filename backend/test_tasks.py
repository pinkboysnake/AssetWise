import unittest
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import partial
from unittest.mock import patch

import httpx

from app.tasks import _history, get_latest_nas100_data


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


@contextmanager
def yahoo_response(payload, status=200):
    requests = []

    def respond(request):
        requests.append(request)
        return httpx.Response(status, json=payload)

    client_factory = partial(httpx.AsyncClient, transport=httpx.MockTransport(respond))
    with patch("app.tasks.httpx.AsyncClient", client_factory):
        yield requests


class YahooFinanceTests(unittest.IsolatedAsyncioTestCase):
    async def test_history_parses_yahoo_ohlcv_and_market_dates(self):
        with yahoo_response(yahoo_payload()) as requests:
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
        with yahoo_response(yahoo_payload()):
            latest = await get_latest_nas100_data()

        self.assertEqual(latest["source"], "Yahoo Finance")
        self.assertEqual(latest["symbol"], "^NDX")
        self.assertEqual(latest["price"], 109.0)
        self.assertEqual(latest["interval"], "1d")
        self.assertEqual(latest["market_time"], "2024-06-04T13:30:00+00:00")

    async def test_rate_limit_is_explicit_without_provider_fallback(self):
        with yahoo_response({}, status=429) as requests:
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
                with yahoo_response(payload):
                    with self.assertRaisesRegex(RuntimeError, "Yahoo Finance"):
                        await _history("^NDX", "max")

    async def test_unsupported_inputs_do_not_request_market_data(self):
        with yahoo_response(yahoo_payload()) as requests:
            with self.assertRaises(ValueError):
                await _history("../invalid", "1y")
            with self.assertRaises(ValueError):
                await _history("^NDX", "4h")
        self.assertEqual(requests, [])


if __name__ == "__main__":
    unittest.main()