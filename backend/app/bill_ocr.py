"""账单截图（ICOST 账单报告）OCR 解析：按文字框位置把数值与标签配对。"""
import difflib
import io
import re
import threading

import numpy as np
from PIL import Image

_MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def _norm(text: str) -> str:
    # OCR 常把大写 I 读成小写 l，统一成 i 再比较
    return re.sub(r"[^a-z\u4e00-\u9fff]", "", text.lower()).replace("l", "i")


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
_INTEGER = re.compile(r"^\d+$")
_COUNT = re.compile(r"^(\d+)\s*[^\d\s.%¥￥]{0,6}$")
_CATEGORY = re.compile(r"^(.{1,12}?)\s*(\d+(?:\.\d+)?)\s*%$")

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
    """合并同一行上紧邻的文字框（如 "Accounting" + "Days"）"""
    merged: list[_Box] = []
    for box in sorted(boxes, key=lambda b: (round(b.cy / max(b.height, 1)), b.x0)):
        last = merged[-1] if merged else None
        if (
            last
            and abs(last.cy - box.cy) < 0.4 * box.height
            and 0 <= box.x0 - last.x1 < 0.8 * box.height
        ):
            last.text += box.text
            last.x1, last.y0, last.y1 = box.x1, min(last.y0, box.y0), max(last.y1, box.y1)
        else:
            merged.append(
                _Box(box.x0, box.y0, box.x1, box.y1, box.text, box.score)
            )
    return merged


def _number(text: str) -> float | None:
    match = _MONEY.match(text.strip())
    return float(match.group(1).replace(",", "")) if match else None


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


def parse_bill(content: bytes) -> tuple[dict, list[str]]:
    try:
        image = Image.open(io.BytesIO(content))
        image.load()
        image = image.convert("RGB")
    except Exception as exc:
        raise BillParseError("无法读取图片文件") from exc

    width, height = image.size
    boxes = []
    for points, text, score in _run_ocr(image):
        box = _Box(points[0][0], points[0][1], points[2][0], points[2][1], str(text).strip(), float(score))
        # 过滤置信度低或字号很小的装饰文字
        if box.text and box.score >= 0.45 and box.height >= 0.02 * width:
            boxes.append(box)
    boxes = _merge_lines(boxes)

    month = _parse_month(boxes, height)
    if not month:
        raise BillParseError("未识别到账单月份，请确认上传的是账单报告截图")

    labels: dict[int, str] = {}
    for index, box in enumerate(boxes):
        key = _norm(box.text)
        if not key:
            continue
        best = max(_LABELS, key=lambda k: difflib.SequenceMatcher(None, key, k).ratio())
        if difflib.SequenceMatcher(None, key, best).ratio() >= 0.85:
            labels[index] = _LABELS[best]

    # 数值位于标签正上方（同一列、最近的一个）
    values = {}
    for index, field in labels.items():
        label = boxes[index]
        best_box, best_gap = None, None
        for i, box in enumerate(boxes):
            if i in labels or _number(box.text) is None:
                continue
            gap = label.y0 - box.y1
            if -0.2 * label.height <= gap <= 0.1 * width and abs(box.x0 - label.x0) <= 0.08 * width:
                if best_gap is None or gap < best_gap:
                    best_box, best_gap = box, gap
        if best_box is not None:
            values[field] = _number(best_box.text)

    categories = []
    money_boxes = [b for b in boxes if _number(b.text) is not None and not _INTEGER.match(b.text)]
    for row in boxes:
        m = _CATEGORY.match(row.text)
        if not m:
            continue
        amounts = [
            b for b in money_boxes
            if b.x0 >= row.x1 and abs(b.cy - row.cy) < 0.6 * row.height
        ]
        if not amounts:
            continue
        amount_box = min(amounts, key=lambda b: b.x0 - row.x1)
        count = None
        below = []
        for b in boxes:
            cm = _COUNT.match(b.text)
            gap = b.y0 - amount_box.y1
            if cm and 0 <= gap <= 0.1 * width and abs(b.x1 - amount_box.x1) <= 0.06 * width:
                below.append((gap, int(cm.group(1))))
        if below:
            count = min(below)[1]
        categories.append(
            {"name": m.group(1).strip(), "amount": _number(amount_box.text), "count": count or 0}
        )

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
    if not categories:
        warnings.append("未识别到支出类别")
    elif sum(c["amount"] for c in categories) > data["expense"] + 0.01:
        warnings.append("类别金额合计超过总支出，请核对识别结果")
    return data, warnings
