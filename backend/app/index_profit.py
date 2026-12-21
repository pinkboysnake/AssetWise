"""年末成分股同口径利润增长：只使用能完整配对的公司财报。"""
import asyncio
import csv
import logging
import math
import re
from datetime import date
from io import StringIO

import httpx

logger = logging.getLogger(__name__)

CHANGES = {"^NDX": ("nasdaq100", 100), "^GSPC": ("sp500", 500)}
ARCHIVES = {"^DJI": ("dowjones", 30), "^FTSE": ("ftse100", 100)}
SHARE_CLASSES = {"GOOG": "GOOGL", "FOX": "FOXA", "NWS": "NWSA", "LBTYK": "LBTYA"}
# 退市后原交易代码可能被复用，按 SEC 永久发行人编号查询。
DELISTED_CIK = {
    "ANSS": 1013462, "ATVI": 718877, "SGEN": 1060736, "XLNX": 743988,
    "ALXN": 899866, "CERN": 804753, "MXIM": 743316, "WBA": 1618921,
    "EA": 712515, "CTRP": 1269238, "SPLK": 1353283, "CTXS": 877890, "WLTW": 1140536,
    "CA": 356028, "CELG": 816284, "DISH": 1001082, "ESRX": 1532063, "HOLX": 859737,
    "MYL": 1623613, "QRTEA": 1355096, "SHPG": 936402,
}
RENAMED = {"FB": "META", "PCLN": "BKNG", "NLOK": "GEN"}
# 这些旧代码仍保有独立财报页，不会跳转到收购方。
ARCHIVED_REPORTS = {"EA", "ATVI", "SPLK", "WBA"}
PREDECESSORS = {"MRVL": (2021, 1058057), "FOXA": (2019, 1308161)}
_sec_lock = asyncio.Lock()
SOURCE_ERRORS = (httpx.HTTPError, ValueError, KeyError, TypeError, csv.Error)
REPORT_ERRORS = SOURCE_ERRORS + (RuntimeError,)


def _companies(tickers, expected):
    companies = set()
    for ticker in tickers:
        code = ticker.strip().upper().replace("/.L", ".L").replace("BT/A.L", "BT-A.L")
        if not re.fullmatch(r"[A-Z0-9][A-Z0-9.-]{0,14}", code):
            raise ValueError("成分代码无效")
        companies.add(SHARE_CLASSES.get(code, code))
    if len(companies) != expected:
        raise ValueError(f"去重后 {len(companies)} 家，预期 {expected} 家")
    return companies


def historical_members(text, years, expected):
    snapshots = {}
    for row in csv.DictReader(StringIO(text)):
        day = date.fromisoformat(row["date"])
        snapshots[day] = row["tickers"]
    results = {}
    for year in years:
        cutoff = date(year, 12, 31)
        # 必须有跨过年末的变更记录，不能把过期档案外推到后续年份。
        if not snapshots or not min(snapshots) <= cutoff <= max(snapshots):
            continue
        day = max(d for d in snapshots if d <= cutoff)
        try:
            results[year] = _companies(snapshots[day].split(","), expected)
        except ValueError as exc:
            logger.warning("%s 年末成分校验失败: %s", year, exc)
    return results


async def _get(client, url):
    response = await client.get(url, timeout=30, follow_redirects=True, headers={"User-Agent": "AssetWise/1.0"})
    response.raise_for_status()
    return response


async def _sec_get(client, url):
    async with _sec_lock:
        await asyncio.sleep(0.15)
    return await _get(client, url)


def _sec_annual_values(facts):
    values = {}
    for item in sorted(facts, key=lambda fact: fact["filed"]):
        if item["form"] not in ("10-K", "10-K/A", "20-F", "20-F/A") or not item.get("start"):
            continue
        end = date.fromisoformat(item["end"])
        # 年报也含季度及比较期数据，按实际财年结束日归年，兼容 52/53 周财年。
        if 350 <= (end - date.fromisoformat(item["start"])).days <= 375 and math.isfinite(item["val"]):
            values[str(end.year)] = item["val"]
    return values


async def _sec_income(client, cik, currency, needed):
    values = {}
    tags = ["us-gaap/NetIncomeLoss", "us-gaap/NetIncomeLossAvailableToCommonStockholdersBasic",
            "ifrs-full/ProfitLossAttributableToOwnersOfParent"]
    if cik in (1014473, 1623613):  # VeriSign 和 Mylan 早期年报使用 ProfitLoss。
        tags.insert(1, "us-gaap/ProfitLoss")
    for tag in tags:
        url = f"https://data.sec.gov/api/xbrl/companyconcept/CIK{cik:010d}/{tag}.json"
        try:
            response = await _sec_get(client, url)
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code == 404:
                continue
            raise
        facts = response.json()["units"].get(currency, [])
        for year, amount in _sec_annual_values(facts).items():
            if year in needed:
                values.setdefault(year, amount)
        if needed <= values.keys():
            break
    return values


async def _membership(client, symbol, last_year):
    if symbol in CHANGES:
        slug, count = CHANGES[symbol]
        url = f"https://raw.githubusercontent.com/thuningxu/sp500nq100/main/{slug}_components_history.csv"
        response = await _get(client, url)
        first = min(date.fromisoformat(row["date"]).year for row in csv.DictReader(StringIO(response.text)))
        years = range(first, last_year + 1)
        return years, historical_members(response.text, years, count), "thuningxu/sp500nq100 历史变更表"
    if symbol in ARCHIVES:
        slug, count = ARCHIVES[symbol]
        results = {}
        years = range(2023, last_year + 1)
        for year in reversed(years):
            url = f"https://yfiua.github.io/index-constituents/{year + 1}/01/constituents-{slug}.csv"
            try:
                response = await _get(client, url)
                rows = csv.DictReader(StringIO(response.text))
                results[year] = _companies((row["Symbol"] for row in rows), count)
            except SOURCE_ERRORS as exc:
                logger.warning("%s %s 成分存档读取失败: %s", symbol, year, exc)
        return years, results, "yfiua/index-constituents 次年元旦休市存档"
    return [], {}, ""


async def _fx(client, year):
    try:
        response = await _get(client, f"https://api.frankfurter.dev/v1/{year}-12-31?base=USD")
        data = response.json()
        day = date.fromisoformat(data["date"])
        if data["base"] != "USD" or not 0 <= (date(year, 12, 31) - day).days <= 7:
            raise ValueError("年末汇率日期或币种不匹配")
        return {**data["rates"], "USD": 1}
    except SOURCE_ERRORS as exc:
        logger.warning("%s 年末汇率不可用: %s", year, exc)
        return {"USD": 1}


def _income(report, year, rates, target):
    amount = report["values"].get(str(year))
    currency = report.get("currency")
    if amount is None or not currency:
        return None
    if currency == target:
        return amount
    fx = rates.get(year, {})
    if not (fx.get(currency, 0) > 0 and fx.get(target, 0) > 0):
        return None
    return amount * fx[target] / fx[currency]


def chain_profits(years, membership, reports, rates, target):
    points, gaps = [], []
    for year in years:
        companies = membership.get(year)
        if not companies:
            gaps.append({"year": year, "reason": "无完整年末成分名单"})
            continue
        missing, previous, current = [], [], []
        for code in sorted(companies):
            report = reports.get(code)
            before = _income(report, year - 1, rates, target) if report else None
            after = _income(report, year, rates, target) if report else None
            if before is None or after is None:
                missing.append(code)
            else:
                previous.append(before)
                current.append(after)
        if missing:
            gaps.append({"year": year, "reason": f"{len(missing)}/{len(companies)} 家缺少配对财报或汇率",
                         "missing": missing})
            continue
        denominator = math.fsum(previous)
        if denominator <= 0:
            gaps.append({"year": year, "reason": "上年净利润合计非正"})
            continue
        ratio = math.fsum(current) / denominator
        if not points or points[-1]["year"] != year - 1:
            if points:
                gaps.append({"year": points[-1]["year"], "reason": "早期序列不连续，仅展示最近连续区间"})
            points = [{"year": year - 1, "profit": 1}]
        points.append({"year": year, "profit": points[-1]["profit"] * ratio,
                       "growth": ratio - 1, "count": len(companies)})
    return points, gaps


async def build_index_profit(client, symbol, last_year, fetch_report):
    try:
        years, membership, source = await _membership(client, symbol, last_year)
    except SOURCE_ERRORS as exc:
        logger.warning("%s 历史名单获取失败: %s", symbol, exc)
        raise RuntimeError("历史成分名单获取失败，请稍后重试") from exc
    required = {}
    for year, members in membership.items():
        for code in members:
            required.setdefault(code, set()).update((str(year - 1), str(year)))
    companies = sorted(required)
    reports = {}
    ciks = {}
    sec_blocked = False
    if companies and symbol != "^FTSE":
        try:
            directory = await _sec_get(client, "https://www.sec.gov/files/company_tickers.json")
            entries = directory.json()
            if not isinstance(entries, dict):
                raise ValueError("SEC 发行人目录格式无效")
            ciks = {row["ticker"]: int(row["cik_str"]) for row in entries.values()}
        except SOURCE_ERRORS as exc:
            logger.warning("SEC 发行人目录不可用: %s", exc)
            sec_blocked = isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code in (403, 429)
        ciks.update(DELISTED_CIK)

    async def load(code):
        nonlocal sec_blocked
        ticker = RENAMED.get(code, code)
        if code not in DELISTED_CIK or code in ARCHIVED_REPORTS:
            try:
                reports[code] = await fetch_report(ticker)
            except REPORT_ERRORS as exc:
                logger.warning("%s 成分股财报不可用: %s", code, exc)
        report = reports.get(code, {})
        values = report.get("values", {})
        needed = required[code] - values.keys()
        cik = ciks.get(ticker)
        currency = report.get("currency") or ("CNY" if code == "CTRP" else "USD")
        issuers = []
        if code in PREDECESSORS:
            cutoff, predecessor = PREDECESSORS[code]
            prior = {y for y in needed if int(y) < cutoff}
            issuers.append((predecessor, prior))
            needed -= prior
        issuers.append((cik, needed))
        for issuer, missing in issuers:
            if sec_blocked or not issuer or not missing:
                continue
            try:
                extra = await _sec_income(client, issuer, currency, missing)
                if extra:
                    values = {**extra, **values}
                    reports[code] = {"currency": currency, "values": values, "sec": True}
            except REPORT_ERRORS as exc:
                logger.warning("%s SEC 年报不可用: %s", code, exc)
                if isinstance(exc, httpx.HTTPStatusError) and exc.response.status_code in (403, 429):
                    sec_blocked = True

    for start in range(0, len(companies), 4):
        await asyncio.gather(*(load(code) for code in companies[start:start + 4]))
    target = "GBP" if symbol == "^FTSE" else "USD"
    rates = {}
    if any(r.get("currency") not in (None, target) for r in reports.values()):
        dates = sorted(set(membership) | {y - 1 for y in membership})
        rates = dict(zip(dates, await asyncio.gather(*(_fx(client, y) for y in dates))))
    points, gaps = chain_profits(years, membership, reports, rates, target)
    if not years:
        gaps.append({"year": last_year, "reason": "暂无可用的历史年末成分名单"})
    return {"kind": "members", "points": points, "gaps": gaps, "source": source, "currency": target,
            "warning": "SEC 暂时拒绝访问，部分历史财报无法补齐。" if sec_blocked else "",
            "sec": any(r.get("sec") for r in reports.values())}
