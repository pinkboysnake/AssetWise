import os
import tempfile
import unittest
from unittest.mock import AsyncMock, patch

import httpx

from app import database
from app.security import create_access_token
from main import app


class PaperTradingTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        fd, self.db_path = tempfile.mkstemp(suffix=".db")
        os.close(fd)
        self.prev_engine = database.engine
        self.prev_session = database.Session
        self.prev_dialect = database.dialect
        self.url = f"sqlite+aiosqlite:///{self.db_path}"
        self.patch_db = patch.object(database.settings, "database_url", self.url)
        self.patch_mysql = patch.object(database.settings, "mysql_url", "")
        self.patch_db.start()
        self.patch_mysql.start()
        await database.init_db()

    async def asyncTearDown(self):
        await database.close_db()
        database.engine = self.prev_engine
        database.Session = self.prev_session
        database.dialect = self.prev_dialect
        self.patch_mysql.stop()
        self.patch_db.stop()
        if os.path.exists(self.db_path):
            os.remove(self.db_path)

    def _auth_headers(self, username: str) -> dict[str, str]:
        token = create_access_token(username)
        return {"Authorization": f"Bearer {token}"}

    async def test_buy_sell_and_user_isolation(self):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            # 1. 自动初始化默认账户
            resp = await client.get("/api/paper/account", headers=self._auth_headers("alice"))
            self.assertEqual(resp.status_code, 200)
            data = resp.json()
            self.assertEqual(data["account"]["initial_cash"], 100000.0)
            self.assertEqual(data["account"]["cash"], 100000.0)
            self.assertEqual(data["positions"], [])
            self.assertEqual(data["orders"], [])

            # 2. 买入 10 股 AAPL @ 200.0（手续费 0.1% = 2.0，总支出 2002.0）
            buy1 = await client.post(
                "/api/paper/orders",
                headers=self._auth_headers("alice"),
                json={"symbol": "aapl", "side": "BUY", "quantity": 10, "price": 200.0, "note": "建仓"},
            )
            self.assertEqual(buy1.status_code, 200)
            d1 = buy1.json()
            self.assertAlmostEqual(d1["account"]["cash"], 97998.0, places=4)
            self.assertEqual(len(d1["positions"]), 1)
            self.assertEqual(d1["positions"][0]["symbol"], "AAPL")
            self.assertAlmostEqual(d1["positions"][0]["quantity"], 10.0)
            self.assertAlmostEqual(d1["positions"][0]["avg_cost"], 200.2, places=4)

            # 3. 加仓 10 股 AAPL @ 220.0（手续费 2.2，总支出 2202.2；新均价 (2002+2202.2)/20 = 210.21）
            buy2 = await client.post(
                "/api/paper/orders",
                headers=self._auth_headers("alice"),
                json={"symbol": "AAPL", "side": "BUY", "quantity": 10, "price": 220.0},
            )
            self.assertEqual(buy2.status_code, 200)
            d2 = buy2.json()
            self.assertAlmostEqual(d2["positions"][0]["quantity"], 20.0)
            self.assertAlmostEqual(d2["positions"][0]["avg_cost"], 210.21, places=4)

            # 4. 卖出 5 股 AAPL @ 250.0（金额 1250，手续费 1.25，净回收 1248.75，实现盈亏 1248.75 - 5*210.21 = 197.7）
            sell1 = await client.post(
                "/api/paper/orders",
                headers=self._auth_headers("alice"),
                json={"symbol": "AAPL", "side": "SELL", "quantity": 5, "price": 250.0},
            )
            self.assertEqual(sell1.status_code, 200)
            d3 = sell1.json()
            self.assertAlmostEqual(d3["order"]["realized_pnl"], 197.7, places=4)
            self.assertAlmostEqual(d3["realized_pnl_total"], 197.7, places=4)
            self.assertAlmostEqual(d3["positions"][0]["quantity"], 15.0)

            # 5. 全部卖出剩余 15 股，持仓清空
            sell2 = await client.post(
                "/api/paper/orders",
                headers=self._auth_headers("alice"),
                json={"symbol": "AAPL", "side": "SELL", "quantity": 15, "price": 250.0},
            )
            self.assertEqual(sell2.status_code, 200)
            self.assertEqual(sell2.json()["positions"], [])

            # 6. 用户隔离：bob 仍为全新 100000 账户
            bob = await client.get("/api/paper/account", headers=self._auth_headers("bob"))
            self.assertEqual(bob.status_code, 200)
            self.assertEqual(bob.json()["account"]["cash"], 100000.0)
            self.assertEqual(bob.json()["orders"], [])

    async def test_validation_live_quote_cash_adjust_and_reset(self):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            headers = self._auth_headers("alice")

            # 资金不足拦截
            too_much = await client.post(
                "/api/paper/orders",
                headers=headers,
                json={"symbol": "NVDA", "side": "BUY", "quantity": 10000, "price": 100.0},
            )
            self.assertEqual(too_much.status_code, 400)

            # 无持仓卖出拦截
            no_pos = await client.post(
                "/api/paper/orders",
                headers=headers,
                json={"symbol": "NVDA", "side": "SELL", "quantity": 1, "price": 100.0},
            )
            self.assertEqual(no_pos.status_code, 400)

            # 收益率指数不可交易
            yield_idx = await client.post(
                "/api/paper/orders",
                headers=headers,
                json={"symbol": "^IRX", "side": "BUY", "quantity": 1, "price": 4.5},
            )
            self.assertEqual(yield_idx.status_code, 400)

            # 省略 price 时自动取最新收盘价
            with patch(
                "app.routers.paper.get_quotes_batch",
                new=AsyncMock(return_value={"BTC-USD": [{"date": "2026-12-11", "close": 80000.0}]}),
            ):
                live_buy = await client.post(
                    "/api/paper/orders",
                    headers=headers,
                    json={"symbol": "BTC-USD", "side": "BUY", "quantity": 0.5},
                )
            self.assertEqual(live_buy.status_code, 200)
            self.assertAlmostEqual(live_buy.json()["order"]["price"], 80000.0)
            self.assertAlmostEqual(live_buy.json()["order"]["fee"], 40.0)

            # 追加资金
            cash_resp = await client.post(
                "/api/paper/cash",
                headers=headers,
                json={"amount": 25000.0},
            )
            self.assertEqual(cash_resp.status_code, 200)
            self.assertAlmostEqual(cash_resp.json()["account"]["initial_cash"], 125000.0)
            self.assertAlmostEqual(cash_resp.json()["account"]["cash"], 84960.0)

            # 转出超额资金拦截
            bad_withdraw = await client.post(
                "/api/paper/cash",
                headers=headers,
                json={"amount": -100000.0},
            )
            self.assertEqual(bad_withdraw.status_code, 400)

            # 重置账户
            reset_resp = await client.post(
                "/api/paper/reset",
                headers=headers,
                json={"initial_cash": 50000.0, "commission_rate": 0.0005},
            )
            self.assertEqual(reset_resp.status_code, 200)
            reset_data = reset_resp.json()
            self.assertEqual(reset_data["account"]["initial_cash"], 50000.0)
            self.assertEqual(reset_data["account"]["cash"], 50000.0)
            self.assertAlmostEqual(reset_data["account"]["commission_rate"], 0.0005)
            self.assertEqual(reset_data["positions"], [])
            self.assertEqual(reset_data["orders"], [])
