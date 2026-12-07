"""账单截图（ICOST 账单报告）OCR 解析：按文字框位置把数值与标签配对。

支持两种版式：
- 卡片版（旧）：金额在标签上方，含最大支出、账单数、记账天数等；
- 长图版（新）：金额在标签下方，含结余、退款、报销、转账、带环比的完整类别和每日汇总表。
"""
import difflib
import io
import re
import threading
from datetime import date

import numpy as np
from PIL import Image

_MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def _norm(text: str) -> str:
    # OCR 常把大写 I 读成小写 l，统一成 i 再比较
    return re.sub(r"[^a-z\u4e00-\u9fff]", "", text.lower()).replace("l", "i")


def _label_map(mapping: dict[str, str]) -> dict[str, str]:
    return {_norm(key): field for key, field in mapping.items()}


# 长图版：标签在上、金额在下
_REPORT_LABELS = _label_map({
    "Expense": "expense",
    "Income": "income",
    "Balance": "balance",
    "Daily Expense": "dailyExpense",
    "Refund": "refund",
    "Refund (Income)": "refundIncome",
    "Discount": "discount",
    "Fee": "fee",
    "Pending": "claimPending",
    "Claim (Recorded)": "claimRecorded",
    "Repayment": "repayment",
    "Collect": "collect",
    "支出": "expense",
    "收入": "income",
    "结余": "balance",
    "日均支出": "dailyExpense",
    "退款": "refund",
    "退款(收入)": "refundIncome",
    "优惠": "discount",
    "手续费": "fee",
    "待报销": "claimPending",
    "报销(已入账)": "claimRecorded",
    "还款": "repayment",
    "收款": "collect",
})
# 只在长图版出现的标签，用来判断版式
_REPORT_ONLY = {
    "balance", "dailyExpense", "refund", "refundIncome", "discount", "fee",
    "claimPending", "claimRecorded", "repayment", "collect",
}
_REPORT_EXTRA_FIELDS = (
    "balance", "dailyExpense", "refund", "refundIncome", "discount", "fee",
    "claimPending", "claimRecorded", "repayment", "collect",
)
_SUMMARY_HEADERS = {_norm(t) for t in ("Monthly Summary", "Monthly Summary(CNY)", "月度汇总", "每月汇总", "月汇总")}
_TOTAL_KEYS = {_norm(t) for t in ("Total", "合计", "总计")}

# 英文版 ICOST 一级类别 -> 中文（与 Excel 模板类别保持一致）
_CATEGORY_NAMES = {
    "food": "餐饮", "dining": "餐饮", "shop": "购物", "shopping": "购物",
    "traffic": "交通", "transport": "交通", "transportation": "交通",
    "housing": "居住", "house": "居住", "comm": "通讯", "communication": "通讯",
    "dress": "服饰", "clothing": "服饰", "beauty": "美容", "digital": "数码",
    "entertainment": "娱乐", "fun": "娱乐", "medical": "医疗", "health": "医疗",
    "education": "教育", "study": "教育", "snack": "零食", "snacks": "零食",
    "travel": "旅行", "social": "人情", "gift": "礼物", "pet": "宠物",
    "sport": "运动", "sports": "运动", "daily": "日用", "others": "其他", "other": "其他",
}

_LABELS = {
    _norm(key): field
    for key, field in {
        "Expense": "expense",
        "Income": "income",
        "Expense/Income": "ratio",
        "Maximum Expense": "maxExpense",
        "Maximum Income": "maxIncome",
        "Maximum Transfer": "maxTransfer",
        "Net Assets Increased": "netAssetsIncreased",
        "Total Bills": "totalBills",
        "Accounting Days": "accountingDays",
        "支出": "expense",
        "收入": "income",
        "支出/收入": "ratio",
        "最大支出": "maxExpense",
        "最大收入": "maxIncome",
        "最大转账": "maxTransfer",
        "净资产增加": "netAssetsIncreased",
        "账单数": "totalBills",
        "记账天数": "accountingDays",
    }.items()
}

_MONEY = re.compile(r"^[¥￥$Y]?\s*(-?[\d,]+(?:\.\d+)?)$")
# 金额 token：允许货币符号被误识别成其他字符（如 "?33.73"），负号可在符号前后
_MONEY_TOKEN = re.compile(r"(-?)\s*[^\d\s,.\-]{0,2}\s*(-?)(\d[\d,]*\.\d{1,2})")
_INTEGER = re.compile(r"^\d+$")
_COUNT = re.compile(r"^(\d+)\s*[^\d\s.%¥￥]{0,6}$")
_CATEGORY = re.compile(r"^(.{1,12}?)\s*(\d+(?:\.\d+)?)\s*%$")
_DAY = re.compile(r"^(\d{1,2})[-/.](\d{1,2})$")

_ocr = None
_lock = threading.Lock()


class BillParseError(ValueError):
    pass


class _Box:
    __slots__ = ("x0", "y0", "x1", "y1", "text", "score")

    def __init__(self, x0, y0, x1, y1, text, score):
        self.x0, self.y0, self.x1, self.y1 = x0, y0, x1, y1
        self.text, self.score = text, score

    @property
    def height(self):
        return self.y1 - self.y0

    @property
    def cy(self):
        return (self.y0 + self.y1) / 2


def _run_ocr(image: Image.Image):
    global _ocr
    with _lock:
        if _ocr is None:
            from rapidocr_onnxruntime import RapidOCR

            _ocr = RapidOCR()
        # 放宽阈值才能识别出单个大号数字（如记账天数 "9"）
        result, _ = _ocr(
            np.array(image), text_score=0.3, box_thresh=0.3, unclip_ratio=2.0
        )
    return result or []


def _merge_lines(boxes: list[_Box]) -> list[_Box]:
    """合并同一行上紧邻的文字框（如 "Accounting" + "Days"），金额框不并入前面的文字"""
    merged: list[_Box] = []
    for box in sorted(boxes, key=lambda b: (round(b.cy / max(b.height, 1)), b.x0)):
        last = merged[-1] if merged else None
        if (
            last
            and abs(last.cy - box.cy) < 0.4 * box.height
            and 0 <= box.x0 - last.x1 < 0.8 * box.height
            and _amounts(box.text) is None
        ):
            last.text += box.text
            last.x1, last.y0, last.y1 = box.x1, min(last.y0, box.y0), max(last.y1, box.y1)
        else:
            merged.append(
                _Box(box.x0, box.y0, box.x1, box.y1, box.text, box.score)
            )
    return merged


def _amounts(text: str) -> list[float] | None:
    """文字框完全由金额组成时返回金额列表（OCR 可能把相邻两个金额读成一个框）"""
    text = text.strip()
    values, pos = [], 0
    for match in _MONEY_TOKEN.finditer(text):
        if text[pos:match.start()].strip():
            return None
        sign = -1 if (match.group(1) or match.group(2)) else 1
        values.append(sign * float(match.group(3).replace(",", "")))
        pos = match.end()
    if not values or text[pos:].strip():
        return None
    return values


def _number(text: str) -> float | None:
    match = _MONEY.match(text.strip())
    if match:
        return float(match.group(1).replace(",", ""))
    values = _amounts(text)
    return values[0] if values and len(values) == 1 else None


def _parse_month(boxes: list[_Box], height: int) -> str | None:
    for box in sorted(boxes, key=lambda b: b.y0):
        if box.y0 > height * 0.3:
            break
        text = box.text
        m = re.search(r"([A-Za-z]{3,9})\.?,?\s*(\d{4})", text)
        if m and m.group(1)[:3].lower() in _MONTHS:
            return f"{m.group(2)}-{_MONTHS[m.group(1)[:3].lower()]:02d}"
        m = re.search(r"(\d{4})\s*年\s*(\d{1,2})\s*月", text) or re.search(
            r"(\d{4})[-/.](\d{1,2})\b", text
        )
        if m and 1 <= int(m.group(2)) <= 12:
            return f"{m.group(1)}-{int(m.group(2)):02d}"
    return None


def _match_labels(boxes: list[_Box], table: dict[str, str]) -> dict[int, str]:
    labels: dict[int, str] = {}
    for index, box in enumerate(boxes):
        key = _norm(box.text)
        if not key:
            continue
        best = max(table, key=lambda k: difflib.SequenceMatcher(None, key, k).ratio())
        if difflib.SequenceMatcher(None, key, best).ratio() >= 0.85:
            labels[index] = table[best]
    return labels


def _pair_values(boxes: list[_Box], labels: dict[int, str], width: int, below: bool) -> dict:
    """数值与标签同列：卡片版在标签正上方，长图版在正下方；同一字段以最靠上的标签为准"""
    values = {}
    for index in sorted(labels, key=lambda i: boxes[i].y0):
        field = labels[index]
        if field in values:
            continue
        label = boxes[index]
        best_box, best_gap = None, None
        for i, box in enumerate(boxes):
            if i in labels or _number(box.text) is None:
                continue
            gap = box.y0 - label.y1 if below else label.y0 - box.y1
            if -0.2 * label.height <= gap <= 0.1 * width and abs(box.x0 - label.x0) <= 0.08 * width:
                if best_gap is None or gap < best_gap:
                    best_box, best_gap = box, gap
        if best_box is not None:
            values[field] = _number(best_box.text)
    return values


def _category_name(raw: str) -> str:
    name = raw.strip().rstrip(".").strip()
    return _CATEGORY_NAMES.get(re.sub(r"[^a-z]", "", name.lower()), name)


def _parse_categories(boxes: list[_Box], raw: list[_Box], width: int) -> list[dict]:
    """类别行：名称+占比，右侧为金额（长图版金额前还有较上月变化），金额下方为笔数"""
    categories: list[dict] = []
    for row in sorted(boxes, key=lambda b: b.y0):
        m = _CATEGORY.match(row.text)
        if not m or not re.search(r"[A-Za-z\u4e00-\u9fff]", m.group(1)):
            continue
        right = sorted(
            (
                b for b in boxes
                if b.x0 >= row.x1 and abs(b.cy - row.cy) < 0.6 * row.height and _amounts(b.text)
            ),
            key=lambda b: b.x0,
        )
        if not right:
            continue
        tokens = [value for b in right for value in _amounts(b.text)]
        amount_box = right[-1]
        below = []
        for b in raw:
            cm = _COUNT.match(b.text)
            gap = b.y0 - amount_box.y1
            if cm and 0 <= gap <= 0.1 * width and abs(b.x1 - amount_box.x1) <= 0.06 * width:
                below.append((gap, int(cm.group(1))))
        name = _category_name(m.group(1))
        if any(item["name"] == name for item in categories):
            continue
        item = {"name": name, "amount": abs(tokens[-1]), "count": min(below)[1] if below else 0}
        if len(tokens) >= 2:
            item["change"] = tokens[-2]
        categories.append(item)
    return categories


def _parse_days(boxes: list[_Box], month: str, width: int) -> tuple[list[dict], float | None]:
    """长图版底部的每日汇总表：日期 | 支出 | 收入 | 结余，返回 (每日收支, 表头合计支出)"""
    header = next(
        (
            b for b in sorted(boxes, key=lambda b: b.y0)
            if any(_norm(b.text).startswith(key) for key in _SUMMARY_HEADERS)
        ),
        None,
    )
    if header is None:
        return [], None
    below = [b for b in boxes if b.y0 > header.y1]

    def column(*names):
        keys = {_norm(n) for n in names}
        found = sorted((b for b in below if _norm(b.text) in keys), key=lambda b: b.y0)
        return (found[0].x0 + found[0].x1) / 2 if found else None

    centers = {"expense": column("Expense", "支出"), "income": column("Income", "收入")}

    def row_values(row: _Box) -> dict:
        cells = sorted(
            (
                b for b in below
                if b.x0 > row.x1 and abs(b.cy - row.cy) < 0.6 * row.height and _number(b.text) is not None
            ),
            key=lambda b: b.x0,
        )
        result = {}
        for position, key in enumerate(("expense", "income")):
            center = centers[key]
            if center is None:
                cell = cells[position] if len(cells) > position else None
            else:
                near = [b for b in cells if abs((b.x0 + b.x1) / 2 - center) <= 0.12 * width]
                cell = min(near, key=lambda b: abs((b.x0 + b.x1) / 2 - center)) if near else None
            if cell is not None:
                result[key] = abs(_number(cell.text))
        return result

    year, month_no = int(month[:4]), int(month[5:])
    days: dict[str, dict] = {}
    total = None
    for row in below:
        if _norm(row.text) in _TOTAL_KEYS:
            total = row_values(row).get("expense")
            continue
        m = _DAY.match(row.text.strip())
        if not m or int(m.group(1)) != month_no:
            continue
        try:
            day = date(year, month_no, int(m.group(2))).isoformat()
        except ValueError:
            continue
        cells = row_values(row)
        if cells:
            days[day] = {
                "day": day,
                "expense": round(cells.get("expense", 0.0), 2),
                "income": round(cells.get("income", 0.0), 2),
            }
    return [days[key] for key in sorted(days)], total


def _read_boxes(content: bytes) -> tuple[list[_Box], list[_Box], int, int]:
    try:
        image = Image.open(io.BytesIO(content))
        image.load()
        image = image.convert("RGB")
    except Exception as exc:
        raise BillParseError("无法读取图片文件") from exc

    width, height = image.size
    boxes, raw = [], []
    for points, text, score in _run_ocr(image):
        box = _Box(points[0][0], points[0][1], points[2][0], points[2][1], str(text).strip(), float(score))
        if not box.text or box.height < 0.02 * width:
            continue
        # 笔数等单独的小数字置信度偏低，只用于笔数匹配；其余过滤低置信度的装饰文字
        raw.append(box)
        if box.score >= 0.45:
            boxes.append(box)
    return _merge_lines(boxes), raw, width, height


def parse_bill(content: bytes) -> tuple[dict, list[dict], list[str]]:
    """返回 (月度账单, 每日收支, warnings)；每日收支仅长图版截图提供"""
    boxes, raw, width, height = _read_boxes(content)

    month = _parse_month(boxes, height)
    if not month:
        raise BillParseError("未识别到账单月份，请确认上传的是账单报告截图")

    report_labels = _match_labels(boxes, _REPORT_LABELS)
    if any(field in _REPORT_ONLY for field in report_labels.values()):
        return _parse_report(boxes, raw, report_labels, month, width)

    values = _pair_values(boxes, _match_labels(boxes, _LABELS), width, below=False)
    categories = _parse_categories(boxes, raw, width)
    for item in categories:
        item.pop("change", None)

    if values.get("expense") is None:
        raise BillParseError("未识别到总支出金额")

    data = {
        "month": month,
        "expense": values["expense"],
        "income": values.get("income", 0.0),
        "maxExpense": values.get("maxExpense"),
        "maxIncome": values.get("maxIncome", 0.0),
        "maxTransfer": values.get("maxTransfer", 0.0),
        "netAssetsIncreased": values.get("netAssetsIncreased", 0.0),
        "totalBills": int(values["totalBills"]) if values.get("totalBills") is not None else None,
        "accountingDays": int(values["accountingDays"]) if values.get("accountingDays") is not None else None,
        "categories": categories,
    }

    warnings = []
    for field, label in (
        ("income", "总收入"),
        ("maxExpense", "单笔最大支出"),
        ("totalBills", "账单数"),
        ("accountingDays", "记账天数"),
    ):
        if values.get(field) is None:
            warnings.append(f"未识别到{label}")
    _check_categories(data, warnings)
    return data, [], warnings


def _parse_report(boxes, raw, labels, month, width) -> tuple[dict, list[dict], list[str]]:
    values = _pair_values(boxes, labels, width, below=True)
    if values.get("expense") is None:
        raise BillParseError("未识别到总支出金额")

    categories = _parse_categories(boxes, raw, width)
    days, table_total = _parse_days(boxes, month, width)
    counted = categories and all(item["count"] for item in categories)
    active_days = sum(1 for d in days if d["expense"] or d["income"])
    data = {
        "month": month,
        "expense": abs(values["expense"]),
        "income": abs(values.get("income", 0.0)),
        **{field: values[field] for field in _REPORT_EXTRA_FIELDS if field in values},
        "maxExpense": None,
        "totalBills": sum(item["count"] for item in categories) if counted else None,
        "accountingDays": active_days or None,
        "categories": categories,
    }

    warnings = []
    for field, label in (("income", "总收入"), ("balance", "结余"), ("dailyExpense", "日均支出")):
        if values.get(field) is None:
            warnings.append(f"未识别到{label}")
    if categories and not counted:
        warnings.append("部分类别未识别到笔数，账单数未统计")
    _check_categories(data, warnings)
    if not days:
        warnings.append("未识别到每日汇总表（Monthly Summary），每日收支图不会更新")
    else:
        day_total = round(sum(d["expense"] for d in days), 2)
        expected = table_total if table_total is not None else data["expense"]
        if abs(day_total - expected) > 0.01:
            warnings.append(f"每日支出合计 {day_total:.2f} 与总支出 {expected:.2f} 不一致，可能有日期未识别")
    return data, days, warnings


def _check_categories(data: dict, warnings: list[str]):
    categories = data["categories"]
    if not categories:
        warnings.append("未识别到支出类别")
    elif sum(c["amount"] for c in categories) > data["expense"] + 0.01:
        warnings.append("类别金额合计超过总支出，请核对识别结果")