import unittest

from app.bill_excel import BillImportError, build_workbook, parse_workbook

BILL = {
    "month": "2026-09",
    "source_name": "test.png",
    "data": {
        "month": "2026-09", "expense": 445.99, "income": 100.0, "maxExpense": 120.0,
        "maxIncome": 100.0, "maxTransfer": 0.0, "netAssetsIncreased": 0.0,
        "totalBills": 12, "accountingDays": 9,
        "categories": [{"name": "餐饮", "amount": 300.5, "count": 8}],
    },
}
DAYS = [
    {"day": "2026-09-01", "expense": 30.5, "income": 0.0},
    {"day": "2026-09-02", "expense": 0.0, "income": 100.0},
]


class BillExcelTests(unittest.TestCase):
    def test_export_then_import_round_trips_months_and_days(self):
        bills, days, warnings = parse_workbook(build_workbook([BILL], DAYS))
        self.assertEqual([bill["month"] for bill in bills], ["2026-09"])
        self.assertEqual(bills[0]["data"]["expense"], 445.99)
        self.assertEqual(days, DAYS)
        self.assertEqual(warnings, [])

    def test_report_fields_and_category_change_round_trip(self):
        data = {
            **BILL["data"], "maxExpense": None, "refund": 12.5, "claimPending": 0.0,
            "categories": [{"name": "餐饮", "amount": 300.5, "count": 8, "change": -20.0}],
        }
        bills, _, _ = parse_workbook(build_workbook([{**BILL, "data": data}], []))
        got = bills[0]["data"]
        self.assertEqual((got["refund"], got["claimPending"]), (12.5, 0.0))
        self.assertNotIn("collect", got)
        self.assertEqual(got["categories"][0]["change"], -20.0)

    def test_empty_workbook_is_rejected(self):
        with self.assertRaises(BillImportError):
            parse_workbook(build_workbook([], []))


if __name__ == "__main__":
    unittest.main()
