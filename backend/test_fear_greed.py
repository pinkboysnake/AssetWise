import unittest
from unittest.mock import AsyncMock, patch

from app import fear_greed


class FearGreedTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        fear_greed._cache["stock"] = {"at": 0.0, "data": None}
        fear_greed._cache["crypto"] = {"at": 0.0, "data": None}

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
