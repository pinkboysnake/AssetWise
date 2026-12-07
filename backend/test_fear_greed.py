import unittest
from datetime import date, datetime, timezone
from unittest.mock import AsyncMock, Mock, patch

from app import fear_greed


class FearGreedTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        fear_greed._cache["stock"] = {"at": 0.0, "data": None}
        fear_greed._cache["crypto"] = {"at": 0.0, "data": None}

    async def test_cnn_fills_four_periods_from_history_and_keeps_snapshot_values(self):
        samples = [
            ("2026-03-31", 60), ("2026-03-30", 59), ("2026-03-24", 51),
            ("2026-03-01", 99), ("2026-02-27", 42.24), ("2025-03-31", 10),
        ]
        response = Mock()
        response.json.return_value = {
            "fear_and_greed": {
                "score": 60, "rating": "greed", "timestamp": "2026-03-31T20:00:00Z",
                "previous_close": 58.5,
            },
            "fear_and_greed_historical": {"data": [
                {"x": datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp() * 1000, "y": value}
                for day, value in samples
            ]},
        }
        client = Mock(get=AsyncMock(return_value=response))
        with patch.object(fear_greed, "_get_client", return_value=client):
            result = await fear_greed._fetch_cnn_stock()

        self.assertEqual(
            {key: value for key, value in result.items() if key.startswith("previous_")},
            {
                "previous_close": 58.5, "previous_1_week": 51,
                "previous_1_month": 42.2, "previous_1_year": 10,
            },
        )

    async def test_crypto_uses_dates_for_all_four_periods(self):
        samples = [
            ("2026-03-31", 60), ("2026-03-30", 0), ("2026-03-24", 51),
            ("2026-02-28", 42), ("2025-03-31", 10),
        ]
        response = Mock()
        response.json.return_value = {"data": [
            {
                "timestamp": str(int(datetime.fromisoformat(day).replace(tzinfo=timezone.utc).timestamp())),
                "value": str(value),
            }
            for day, value in samples
        ]}
        client = Mock(get=AsyncMock(return_value=response))
        with patch.object(fear_greed, "_get_client", return_value=client):
            result = await fear_greed._fetch_alternative_crypto()

        self.assertEqual(
            {key: value for key, value in result.items() if key.startswith("previous_")},
            {
                "previous_close": 0, "previous_1_week": 51,
                "previous_1_month": 42, "previous_1_year": 10,
            },
        )
        self.assertGreaterEqual(client.get.call_args.kwargs["params"]["limit"], 367)

    def test_calendar_leap_year_and_insufficient_history(self):
        result = fear_greed._historical_scores(
            [(date(2023, 2, 28), 12), (date(2024, 1, 29), 0), (date(2024, 1, 30), 99)],
            date(2024, 2, 29),
        )
        self.assertEqual(result["previous_1_month"], 0)
        self.assertEqual(result["previous_1_year"], 12)
        self.assertEqual(result["yearly_high"], {"score": 99, "date": "2024-01-30"})
        self.assertEqual(result["yearly_low"], {"score": 0, "date": "2024-01-29"})
        short = fear_greed._historical_scores([(date(2026, 3, 30), 25)], date(2026, 3, 31))
        self.assertEqual(short["previous_close"], 25)
        self.assertEqual(short["yearly_high"], {"score": 25, "date": "2026-03-30"})
        self.assertEqual(short["yearly_low"], {"score": 25, "date": "2026-03-30"})
        self.assertTrue(
            all(
                value is None
                for key, value in short.items()
                if key.startswith("previous_") and key != "previous_close"
            )
        )
        empty = fear_greed._historical_scores([], date(2026, 3, 31))
        self.assertIsNone(empty["yearly_high"])
        self.assertIsNone(empty["yearly_low"])

    async def test_fetches_and_caches_stock_and_crypto(self):
        stock_sample = {
            "score": 24.9,
            "rating": "extreme fear",
            "label": "极度恐慌",
            "previous_close": 15.6,
            "previous_1_week": 18.6,
            "previous_1_month": 32.9,
            "previous_1_year": 17.7,
            "updated_at": "2026-11-27T23:59:59+00:00",
            "source": "CNN Fear & Greed",
        }
        crypto_sample = {
            "score": 11.0,
            "rating": "extreme fear",
            "label": "极度恐慌",
            "previous_close": 10.0,
            "previous_1_week": None,
            "previous_1_month": None,
            "previous_1_year": None,
            "updated_at": "2026-11-29T00:00:00+00:00",
            "source": "Alternative.me",
        }
        with (
            patch.object(fear_greed, "_fetch_cnn_stock", new=AsyncMock(return_value=stock_sample)) as mock_stock,
            patch.object(fear_greed, "_fetch_alternative_crypto", new=AsyncMock(return_value=crypto_sample)) as mock_crypto,
        ):
            first = await fear_greed.get_fear_greed_index()
            second = await fear_greed.get_fear_greed_index()

        self.assertEqual(first["stock"]["score"], 24.9)
        self.assertEqual(first["crypto"]["score"], 11.0)
        self.assertEqual(second, first)
        self.assertEqual(mock_stock.await_count, 1)
        self.assertEqual(mock_crypto.await_count, 1)

    async def test_partial_failure_returns_available_market(self):
        crypto_sample = {
            "score": 62.0,
            "rating": "greed",
            "label": "贪婪",
            "previous_close": 58.0,
            "previous_1_week": None,
            "previous_1_month": None,
            "previous_1_year": None,
            "updated_at": "2026-11-29T00:00:00+00:00",
            "source": "Alternative.me",
        }
        with (
            patch.object(fear_greed, "_fetch_cnn_stock", new=AsyncMock(side_effect=RuntimeError("timeout"))),
            patch.object(fear_greed, "_fetch_alternative_crypto", new=AsyncMock(return_value=crypto_sample)),
        ):
            result = await fear_greed.get_fear_greed_index()

        self.assertIsNone(result["stock"])
        self.assertEqual(result["crypto"]["label"], "贪婪")

    async def test_falls_back_to_stale_cache_on_refresh_failure(self):
        cached = {"score": 48.0, "rating": "neutral", "label": "中性", "source": "CNN Fear & Greed"}
        fear_greed._cache["stock"] = {"at": 0.0, "data": cached}
        with (
            patch.object(fear_greed, "_fetch_cnn_stock", new=AsyncMock(side_effect=RuntimeError("network"))),
            patch.object(fear_greed, "_fetch_alternative_crypto", new=AsyncMock(side_effect=RuntimeError("network"))),
        ):
            result = await fear_greed.get_fear_greed_index(force=True)

        self.assertEqual(result["stock"], cached)
        self.assertIsNone(result["crypto"])

    async def test_raises_when_both_fail_without_cache(self):
        with (
            patch.object(fear_greed, "_fetch_cnn_stock", new=AsyncMock(side_effect=RuntimeError("cnn down"))),
            patch.object(fear_greed, "_fetch_alternative_crypto", new=AsyncMock(side_effect=RuntimeError("alt down"))),
        ):
            with self.assertRaises(RuntimeError):
                await fear_greed.get_fear_greed_index()

    def test_normalize_rating_fallback_by_score(self):
        self.assertEqual(fear_greed._normalize_rating("", 18.0), ("extreme fear", "极度恐慌"))
        self.assertEqual(fear_greed._normalize_rating(None, 35.0), ("fear", "恐慌"))
        self.assertEqual(fear_greed._normalize_rating("unknown", 50.0), ("neutral", "中性"))
        self.assertEqual(fear_greed._normalize_rating("Greed", 65.0), ("greed", "贪婪"))
        self.assertEqual(fear_greed._normalize_rating("Extreme Greed", 82.0), ("extreme greed", "极度贪婪"))


if __name__ == "__main__":
    unittest.main()
