import io
import unittest
from unittest import mock

from PIL import Image

from app import bill_ocr


def _box(x0, y0, x1, y1, text, score=0.8):
    return [[[x0, y0], [x1, y0], [x1, y1], [x0, y1]], text, score]


# 长图版账单（标签在上、金额在下）的简化 OCR 结果，取自真实截图的坐标
REPORT = [
    _box(57, 122, 206, 169, "2026/11"),
    _box(81, 364, 272, 405, "Expense>"),
    _box(579, 363, 747, 403, "Income >"),
    _box(81, 423, 355, 480, "￥2,531.57"),
    _box(579, 422, 740, 477, "￥0.00"),
    _box(81, 555, 264, 594, "Balance>"),
    _box(581, 556, 865, 596, "DailyExpense>"),
    _box(82, 614, 379, 672, "-￥2,531.57"),
    _box(579, 615, 773, 668, "￥87.30"),
    _box(195, 4752, 537, 4801, "Housing 48.59%"),
    _box(563, 4754, 965, 4797, "￥1,230.00￥1,230.00"),
    _box(941, 4818, 967, 4849, "1", 0.44),
    _box(193, 5531, 433, 5580, "Shop 2.12%"),
    _box(670, 5538, 804, 5569, "-￥11.58"),
    _box(813, 5533, 966, 5577, "￥53.75"),
    _box(937, 5595, 967, 5631, "4"),
    _box(122, 6356, 643, 6405, "Monthly Summary(CNY)"),
    _box(91, 6475, 195, 6525, "Date"),
    _box(267, 6478, 450, 6528, "Expense"),
    _box(542, 6478, 703, 6525, "Income"),
    _box(802, 6476, 975, 6525, "Balance"),
    _box(96, 6582, 198, 6627, "Total"),
    _box(260, 6584, 452, 6627, "￥1,283.75"),
    _box(562, 6583, 682, 6627, "￥0.00"),
    _box(91, 6793, 201, 6835, "11-30"),
    _box(259, 6793, 453, 6837, "￥1,230.00"),
    _box(563, 6793, 682, 6837, "¥0.00"),
    _box(810, 6794, 965, 6835, "-1,230.00"),
    _box(106, 9733, 190, 9776, "11-1"),
    _box(288, 9735, 427, 9776, "￥53.75"),
    _box(563, 9733, 682, 9777, "¥0.00"),
]


def _image(width=1080, height=10059):
    buffer = io.BytesIO()
    Image.new("RGB", (width, height), "white").save(buffer, format="PNG")
    return buffer.getvalue()


class ReportLayoutTests(unittest.TestCase):
    def test_parses_report_fields_category_changes_and_daily_table(self):
        with mock.patch.object(bill_ocr, "_run_ocr", return_value=REPORT):
            data, days, warnings = bill_ocr.parse_bill(_image())

        self.assertEqual(data["month"], "2026-11")
        self.assertEqual(
            (data["expense"], data["income"], data["balance"], data["dailyExpense"]),
            (2531.57, 0.0, -2531.57, 87.3),
        )
        self.assertEqual(data["categories"], [
            {"name": "居住", "amount": 1230.0, "count": 1, "change": 1230.0},
            {"name": "购物", "amount": 53.75, "count": 4, "change": -11.58},
        ])
        self.assertEqual((data["totalBills"], data["accountingDays"]), (5, 2))
        self.assertEqual(days, [
            {"day": "2026-11-01", "expense": 53.75, "income": 0.0},
            {"day": "2026-11-30", "expense": 1230.0, "income": 0.0},
        ])
        self.assertEqual(warnings, [])


if __name__ == "__main__":
    unittest.main()
