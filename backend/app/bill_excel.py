"""账单 Excel 导出 / 导入：月度汇总 + 类别明细两张表对应数据库 bills 表。"""
import io
import re
from datetime import date, datetime

from openpyxl import Workbook, load_workbook
from openpyxl.chart import BarChart, LineChart, PieChart, Reference
from openpyxl.chart.label import DataLabelList
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

SUMMARY, DETAIL, COMPARE, HELP = "月度汇总", "类别明细", "类别对比", "使用说明"
CHARTS, DAILY = "图表分析", "每日明细"
SUMMARY_ROWS, DETAIL_ROWS, MONTH_COLS, DAILY_ROWS, TREND_MONTHS = 60, 500, 12, 400, 24
CATEGORIES = ["餐饮", "购物", "交通", "娱乐", "居住", "医疗", "通讯", "教育", "其他"]
MONTH_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")

# 汇总表中手填列 -> 账单字段
INPUT_COLUMNS = {
    2: "expense", 3: "income", 5: "maxExpense", 6: "maxIncome",
    7: "maxTransfer", 8: "netAssetsIncreased", 9: "totalBills", 10: "accountingDays",
}
# 长图版账单截图才有的字段，留空表示截图未提供
EXTRA_COLUMNS = {
    18: "refund", 19: "refundIncome", 20: "discount", 21: "fee",
    22: "claimPending", 23: "claimRecorded", 24: "repayment", 25: "collect",
}
SUMMARY_COLS = max(EXTRA_COLUMNS)

HEADER_FILL = PatternFill("solid", fgColor="1F3A5F")
HEADER_FONT = Font(bold=True, color="FFFFFF")
INPUT_FILL = PatternFill("solid", fgColor="FFF8DC")
CALC_FILL = PatternFill("solid", fgColor="F0F2F5")
SIDE = Side(style="thin", color="D0D5DD")
BORDER = Border(left=SIDE, right=SIDE, top=SIDE, bottom=SIDE)
MONEY = "¥#,##0.00;[Red]-¥#,##0.00"
MONEY_DASH = '¥#,##0.00;[Red]-¥#,##0.00;"-"'
PCT = "0.0%"


class BillImportError(ValueError):
    pass


def _header(ws, titles, widths):
    for col, (title, width) in enumerate(zip(titles, widths), 1):
        cell = ws.cell(row=1, column=col, value=title)
        cell.fill, cell.font, cell.border = HEADER_FILL, HEADER_FONT, BORDER
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        ws.column_dimensions[get_column_letter(col)].width = width
    ws.row_dimensions[1].height = 30
    ws.freeze_panes = "B2"


def _style(cell, fill, fmt=None, align=None):
    cell.fill, cell.border = fill, BORDER
    if fmt:
        cell.number_format = fmt
    if align:
        cell.alignment = Alignment(horizontal=align)


def _build_charts(wb, summary_ws):
    wc = wb.create_sheet(CHARTS)
    wc.column_dimensions["A"].width = 14
    wc.column_dimensions["B"].width = 14
    _style(wc.cell(row=1, column=1, value="饼图月份"), HEADER_FILL)
    wc.cell(row=1, column=1).font = HEADER_FONT
    last_month = f"LOOKUP(2,1/('{SUMMARY}'!$A$2:$A${SUMMARY_ROWS + 1}<>\"\"),'{SUMMARY}'!$A$2:$A${SUMMARY_ROWS + 1})"
    _style(wc.cell(row=1, column=2, value=f"=IFERROR({last_month},\"\")"), INPUT_FILL, "@", "center")
    for k, name in enumerate(CATEGORIES):
        r = k + 3
        _style(wc.cell(row=r, column=1, value=name), CALC_FILL)
        cell = wc.cell(row=r, column=2, value=(
            f"=SUMIFS('{DETAIL}'!$C:$C,'{DETAIL}'!$A:$A,$B$1,'{DETAIL}'!$B:$B,A{r})"))
        _style(cell, CALC_FILL, MONEY_DASH)

    line = LineChart()
    line.title, line.y_axis.title = "每月支出 / 收入趋势", "金额 (¥)"
    for col in (2, 3):
        line.add_data(Reference(summary_ws, min_col=col, min_row=1, max_row=TREND_MONTHS + 1),
                      titles_from_data=True)
    line.set_categories(Reference(summary_ws, min_col=1, min_row=2, max_row=TREND_MONTHS + 1))
    for s in line.series:
        s.marker.symbol, s.smooth = "circle", False
    line.height, line.width = 9, 22
    wc.add_chart(line, "D2")

    pie = PieChart()
    pie.title = "所选月份支出类别占比"
    pie.add_data(Reference(wc, min_col=2, min_row=3, max_row=len(CATEGORIES) + 2))
    pie.set_categories(Reference(wc, min_col=1, min_row=3, max_row=len(CATEGORIES) + 2))
    pie.dataLabels = DataLabelList()
    pie.dataLabels.showPercent = True
    pie.dataLabels.showVal = pie.dataLabels.showCatName = pie.dataLabels.showSerName = False
    pie.height, pie.width = 9, 12
    wc.add_chart(pie, "A15")


def _build_daily(wb, days):
    wd = wb.create_sheet(DAILY)
    _header(wd, ["日期", "支出", "收入", "月份", "7日均支出", "", "月份", "当月支出", "当月收入"],
            [13, 12, 12, 10, 12, 3, 11, 12, 12])
    for offset in range(DAILY_ROWS):
        r = offset + 2
        wd.cell(row=r, column=4, value=f'=IF(A{r}="","",TEXT(A{r},"yyyy-mm"))')
        wd.cell(row=r, column=5, value=(
            f'=IF(OR(A{r}="",B{r}=""),"",AVERAGE(B{max(2, r - 6)}:B{r}))'))
        for col in range(1, 6):
            calc = col in (4, 5)
            fmt = {1: "yyyy-mm-dd", 2: MONEY, 3: MONEY, 5: MONEY}.get(col)
            _style(wd.cell(row=r, column=col), CALC_FILL if calc else INPUT_FILL, fmt,
                   "center" if col in (1, 4) else None)
    for offset in range(TREND_MONTHS):
        r = offset + 2
        wd.cell(row=r, column=7, value=f"=IF('{SUMMARY}'!A{r}=\"\",\"\",'{SUMMARY}'!A{r})")
        wd.cell(row=r, column=8, value=f'=IF(G{r}="","",SUMIFS($B:$B,$D:$D,G{r}))')
        wd.cell(row=r, column=9, value=f'=IF(G{r}="","",SUMIFS($C:$C,$D:$D,G{r}))')
        for col in (7, 8, 9):
            _style(wd.cell(row=r, column=col), CALC_FILL, MONEY_DASH if col > 7 else "@",
                   "center" if col == 7 else None)
    wd.freeze_panes = "A2"

    line = LineChart()
    line.title, line.y_axis.title = "每日支出 / 收入", "金额 (¥)"
    for col in (2, 3, 5):
        line.add_data(Reference(wd, min_col=col, min_row=1, max_row=DAILY_ROWS + 1),
                      titles_from_data=True)
    line.set_categories(Reference(wd, min_col=1, min_row=2, max_row=DAILY_ROWS + 1))
    for s in line.series:
        s.smooth = False
    line.height, line.width = 9, 24
    wd.add_chart(line, "K2")
    for offset, item in enumerate(sorted(days, key=lambda d: d["day"])[:DAILY_ROWS]):
        r = offset + 2
        wd.cell(row=r, column=1, value=date.fromisoformat(item["day"]))
        wd.cell(row=r, column=2, value=item["expense"])
        wd.cell(row=r, column=3, value=item["income"])


def build_workbook(bills: list[dict], days: list[dict] = ()) -> bytes:
    """bills: [{month, data, source_name}]，days: [{day, expense, income}]，按时间升序写入"""
    wb = Workbook()

    ws = wb.active
    ws.title = SUMMARY
    _header(ws, [
        "月份\n(YYYY-MM)", "总支出", "总收入", "结余", "单笔最大支出", "单笔最大收入",
        "最大转账", "净资产增加", "账单数", "记账天数", "笔均支出", "记账日均支出",
        "支出/收入", "较上月支出", "类别合计核对", "来源文件", "备注",
        "退款", "退款(收入)", "优惠", "手续费", "待报销", "报销(已入账)", "还款", "收款",
    ], [12, 13, 13, 13, 14, 14, 12, 13, 9, 10, 12, 14, 11, 12, 13, 28, 30, 11, 12, 11, 11, 11, 13, 11, 11])
    for offset in range(SUMMARY_ROWS):
        r = offset + 2
        ws.cell(row=r, column=4, value=f'=IF(B{r}="","",N(C{r})-B{r})')
        ws.cell(row=r, column=11, value=f'=IF(OR(B{r}="",N(I{r})=0),"",B{r}/I{r})')
        ws.cell(row=r, column=12, value=f'=IF(OR(B{r}="",N(J{r})=0),"",B{r}/J{r})')
        ws.cell(row=r, column=13, value=f'=IF(OR(B{r}="",N(C{r})=0),"",B{r}/C{r})')
        ws.cell(row=r, column=14, value=(
            '=""' if r == 2 else f'=IF(OR(B{r}="",B{r-1}="",N(B{r-1})=0),"",B{r}/B{r-1}-1)'
        ))
        ws.cell(row=r, column=15, value=(
            f"=IF(A{r}=\"\",\"\",ROUND(SUMIFS('{DETAIL}'!$C:$C,'{DETAIL}'!$A:$A,A{r})-B{r},2))"
        ))
        for col in range(1, SUMMARY_COLS + 1):
            calc = col in (4, 11, 12, 13, 14, 15)
            fmt = {1: "@", 9: "0", 10: "0", 13: PCT, 14: "+0.0%;[Red]-0.0%;0.0%"}.get(
                col, MONEY if col in (2, 3, 4, 5, 6, 7, 8, 11, 12, 15, *EXTRA_COLUMNS) else None)
            _style(ws.cell(row=r, column=col), CALC_FILL if calc else INPUT_FILL, fmt,
                   "center" if col in (1, 9, 10) else None)
    ws.conditional_formatting.add(
        f"O2:O{SUMMARY_ROWS + 1}",
        FormulaRule(formula=["AND(ISNUMBER(O2),ABS(O2)>0.01)"],
                    fill=PatternFill("solid", bgColor="FFC7CE")),
    )

    wd = wb.create_sheet(DETAIL)
    _header(wd, ["月份\n(YYYY-MM)", "类别", "金额", "笔数", "占当月支出", "笔均", "备注", "较上月变化"],
            [12, 14, 13, 8, 12, 12, 30, 12])
    for offset in range(DETAIL_ROWS):
        r = offset + 2
        wd.cell(row=r, column=5, value=(
            f"=IF(OR(A{r}=\"\",C{r}=\"\"),\"\",IFERROR(C{r}/SUMIFS('{SUMMARY}'!$B:$B,'{SUMMARY}'!$A:$A,A{r}),\"\"))"
        ))
        wd.cell(row=r, column=6, value=f'=IF(OR(C{r}="",N(D{r})=0),"",C{r}/D{r})')
        for col in range(1, 9):
            calc = col in (5, 6)
            fmt = {1: "@", 3: MONEY, 4: "0", 5: PCT, 6: MONEY, 8: "+¥#,##0.00;-¥#,##0.00;¥0.00"}.get(col)
            _style(wd.cell(row=r, column=col), CALC_FILL if calc else INPUT_FILL, fmt,
                   "center" if col in (1, 4) else None)
    validation = DataValidation(
        type="list", formula1='"' + ",".join(CATEGORIES) + '"',
        allow_blank=True, showErrorMessage=False,
    )
    wd.add_data_validation(validation)
    validation.add(f"B2:B{DETAIL_ROWS + 1}")

    wc = wb.create_sheet(COMPARE)
    wc.column_dimensions["A"].width = 12
    wc.cell(row=1, column=1, value="类别 \\ 月份")
    for i in range(MONTH_COLS):
        col = i + 2
        wc.cell(row=1, column=col, value=f"=IF('{SUMMARY}'!A{i + 2}=\"\",\"\",'{SUMMARY}'!A{i + 2})")
        wc.column_dimensions[get_column_letter(col)].width = 11
    for col in range(1, MONTH_COLS + 2):
        cell = wc.cell(row=1, column=col)
        cell.fill, cell.font, cell.border = HEADER_FILL, HEADER_FONT, BORDER
        cell.alignment = Alignment(horizontal="center")
    first, last = 2, len(CATEGORIES) + 1
    for k, name in enumerate(CATEGORIES):
        r = k + 2
        _style(wc.cell(row=r, column=1, value=name), INPUT_FILL)
        for col in range(2, MONTH_COLS + 2):
            letter = get_column_letter(col)
            cell = wc.cell(row=r, column=col, value=(
                f"=IF({letter}$1=\"\",\"\",SUMIFS('{DETAIL}'!$C:$C,'{DETAIL}'!$A:$A,{letter}$1,'{DETAIL}'!$B:$B,$A{r}))"
            ))
            _style(cell, CALC_FILL, MONEY_DASH)
    total_row = last + 1
    _style(wc.cell(row=total_row, column=1, value="合计"), CALC_FILL)
    wc.cell(row=total_row, column=1).font = Font(bold=True)
    for col in range(2, MONTH_COLS + 2):
        letter = get_column_letter(col)
        cell = wc.cell(row=total_row, column=col, value=f'=IF({letter}$1="","",SUM({letter}{first}:{letter}{last}))')
        _style(cell, CALC_FILL, MONEY_DASH)
        cell.font = Font(bold=True)
    wc.freeze_panes = "B2"

    chart = BarChart()
    chart.type, chart.grouping, chart.overlap = "col", "stacked", 100
    chart.title, chart.y_axis.title = "各月支出构成", "金额 (¥)"
    chart.add_data(Reference(wc, min_col=1, max_col=MONTH_COLS + 1, min_row=first, max_row=last),
                   from_rows=True, titles_from_data=True)
    chart.set_categories(Reference(wc, min_col=2, max_col=MONTH_COLS + 1, min_row=1))
    chart.height, chart.width = 9, 22
    wc.add_chart(chart, f"A{total_row + 3}")

    _build_charts(wb, ws)
    _build_daily(wb, days)

    wh = wb.create_sheet(HELP)
    wh.column_dimensions["A"].width = 110
    lines = [
        ("账单记录使用说明", True),
        ("", False),
        ("1. 每个月在【月度汇总】新增一行（按月份从早到晚排列），填写浅黄色单元格；灰色单元格为公式，不要手动改。", False),
        ("2. 月份用文本 YYYY-MM（例如 2026-10），【月度汇总】与【类别明细】必须写法一致。", False),
        ("3. 在【类别明细】里按月份、类别逐行填写金额和笔数；账单截图只列出前几类时，剩余部分可记为“其他”。", False),
        ("4. 【月度汇总】的“类别合计核对”应为 0；非 0 说明该月类别金额之和与总支出不一致（单元格会变红）。", False),
        ("5. “较上月支出”按相邻行计算，所以月份要按时间顺序连续填写。", False),
        ("6. 【类别对比】自动汇总最近 12 行月份、各类别金额并生成堆叠柱状图；新增类别请在该表 A 列补充。", False),
        ("7. 表格已预置 60 个月、500 条类别明细的公式，超出后向下复制最后一行即可。", False),
        ("8. 在网页【账单分析】点“导入 Excel”可把本文件导入数据库，同月份会被覆盖；只读取浅黄色单元格。", False),
        ("9. 【图表分析】含每月支出/收入折线图和某月类别饼图（在 B1 填月份，默认取最近一个月）。", False),
        ("10. 【每日明细】逐日填写日期、支出、收入，自动生成每日折线图（含 7 日均线）和按月合计；导入时同一日期会被覆盖，网页显示每日走势。", False),
        ("11. 上传 ICOST 长图版账单报告时会额外记录退款、优惠、手续费、报销、还款、收款（【月度汇总】R~Y 列）、类别较上月变化（【类别明细】H 列）和每日收支；旧版截图没有这些数据，可留空。", False),
    ]
    for i, (text, bold) in enumerate(lines, 1):
        cell = wh.cell(row=i, column=1, value=text)
        cell.font = Font(bold=bold, size=14 if bold else 11)
        cell.alignment = Alignment(wrap_text=True, vertical="top")

    detail_row = 2
    for index, bill in enumerate(sorted(bills, key=lambda b: b["month"])):
        data, r = bill["data"], index + 2
        if index >= SUMMARY_ROWS:
            break
        ws.cell(row=r, column=1, value=bill["month"])
        for col, key in INPUT_COLUMNS.items():
            if data.get(key) is not None:
                ws.cell(row=r, column=col, value=data[key])
        for col, key in EXTRA_COLUMNS.items():
            if data.get(key) is not None:
                ws.cell(row=r, column=col, value=data[key])
        if bill.get("source_name"):
            ws.cell(row=r, column=16, value=bill["source_name"])
        categories = data.get("categories", [])
        rows = [(c["name"], c["amount"], c["count"], None, c.get("change")) for c in categories]
        rest_amount = round(data["expense"] - sum(c["amount"] for c in categories), 2)
        rest_count = (data.get("totalBills") or 0) - sum(c["count"] for c in categories)
        if rest_amount > 0 or rest_count > 0:
            rows.append(("其他", rest_amount, rest_count, "截图未列出，按总额差额推算", None))
        for name, amount, count, note, change in rows:
            if detail_row > DETAIL_ROWS + 1:
                break
            wd.cell(row=detail_row, column=1, value=bill["month"])
            wd.cell(row=detail_row, column=2, value=name)
            wd.cell(row=detail_row, column=3, value=amount)
            wd.cell(row=detail_row, column=4, value=count)
            if note:
                wd.cell(row=detail_row, column=7, value=note)
            if change is not None:
                wd.cell(row=detail_row, column=8, value=change)
            detail_row += 1

    buffer = io.BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def _number(value) -> float | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    if isinstance(value, (int, float)):
        return float(value)
    try:
        return float(re.sub(r"[¥￥,\s]", "", str(value)))
    except ValueError:
        return None


def _month(value) -> str | None:
    if isinstance(value, (datetime, date)):
        return value.strftime("%Y-%m")
    if value is None:
        return None
    text = str(value).strip().replace("/", "-").replace(".", "-")
    match = re.match(r"^(\d{4})-(\d{1,2})$", text)
    if match:
        text = f"{match.group(1)}-{int(match.group(2)):02d}"
    return text if MONTH_RE.match(text) else None


def _day(value) -> str | None:
    if isinstance(value, datetime):
        return value.date().isoformat()
    if isinstance(value, date):
        return value.isoformat()
    if value is None:
        return None
    match = re.match(r"^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$", str(value).strip())
    if not match:
        return None
    try:
        return date(*(int(part) for part in match.groups())).isoformat()
    except ValueError:
        return None


def _parse_days(ws, warnings: list[str]) -> list[dict]:
    days: dict[str, dict] = {}
    for row_no, row in enumerate(ws.iter_rows(min_row=2, max_col=3, values_only=True), 2):
        raw_day, expense, income = row
        if raw_day is None and expense is None and income is None:
            continue
        day = _day(raw_day)
        expense_value, income_value = _number(expense), _number(income)
        if not day or (expense_value is None and income_value is None):
            warnings.append(f"{DAILY} 第 {row_no} 行日期或金额无效，已跳过")
            continue
        days[day] = {
            "day": day,
            "expense": round(expense_value or 0.0, 2),
            "income": round(income_value or 0.0, 2),
        }
    return [days[key] for key in sorted(days)]


def parse_workbook(content: bytes) -> tuple[list[dict], list[dict], list[str]]:
    """读取【月度汇总】【类别明细】【每日明细】的手填列，返回 (月度账单, 每日收支, warnings)"""
    try:
        wb = load_workbook(io.BytesIO(content), data_only=True)
    except Exception as exc:
        raise BillImportError("无法读取 Excel 文件，请上传 .xlsx 格式") from exc
    if SUMMARY not in wb.sheetnames:
        raise BillImportError(f"缺少工作表“{SUMMARY}”，请使用导出的模板")

    warnings: list[str] = []
    categories: dict[str, list[dict]] = {}
    if DETAIL in wb.sheetnames:
        for row_no, row in enumerate(wb[DETAIL].iter_rows(min_row=2, max_col=8, values_only=True), 2):
            raw_month, name, amount, count = row[:4]
            if raw_month is None and name is None and amount is None:
                continue
            month = _month(raw_month)
            amount_value = _number(amount)
            if not month or not name or amount_value is None:
                warnings.append(f"{DETAIL} 第 {row_no} 行信息不完整，已跳过")
                continue
            item = {
                "name": str(name).strip()[:12],
                "amount": round(amount_value, 2),
                "count": int(_number(count) or 0),
            }
            change = _number(row[7])
            if change is not None:
                item["change"] = round(change, 2)
            categories.setdefault(month, []).append(item)

    bills = []
    seen = set()
    for row_no, row in enumerate(wb[SUMMARY].iter_rows(min_row=2, max_col=SUMMARY_COLS, values_only=True), 2):
        if all(cell is None for cell in row[:10]):
            continue
        month = _month(row[0])
        expense = _number(row[1])
        if not month or expense is None:
            if row[0] is not None or row[1] is not None:
                warnings.append(f"{SUMMARY} 第 {row_no} 行月份或总支出无效，已跳过")
            continue
        if month in seen:
            warnings.append(f"{SUMMARY} 中 {month} 重复，已使用最后一行")
        seen.add(month)
        data = {"month": month, "expense": round(expense, 2)}
        for col, key in INPUT_COLUMNS.items():
            if key == "expense":
                continue
            value = _number(row[col - 1])
            if key in ("totalBills", "accountingDays"):
                data[key] = int(value) if value is not None else None
            elif key == "maxExpense":
                data[key] = value
            else:
                data[key] = value if value is not None else 0.0
        for col, key in EXTRA_COLUMNS.items():
            value = _number(row[col - 1])
            if value is not None:
                data[key] = value
        data["categories"] = categories.get(month, [])
        total = sum(c["amount"] for c in data["categories"])
        if total > data["expense"] + 0.01:
            warnings.append(f"{month} 类别金额合计 {total:.2f} 超过总支出，请核对")
        bills = [b for b in bills if b["month"] != month] + [{"month": month, "data": data}]
    days = _parse_days(wb[DAILY], warnings) if DAILY in wb.sheetnames else []
    if not bills and not days:
        raise BillImportError("没有可导入的数据（月度汇总需要月份和总支出，每日明细需要日期和金额）")
    return bills, days, warnings
