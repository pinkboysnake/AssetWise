import asyncio
from datetime import datetime
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile

from app.bill_excel import BillImportError, build_workbook, parse_workbook
from app.bill_ocr import BillParseError, parse_bill
from app.database import delete_bill, load_bill_days, load_bills, save_bill, save_bill_days
from app.security import get_current_user

router = APIRouter(prefix="/api/bills", tags=["bills"])

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MAX_EXCEL_BYTES = 5 * 1024 * 1024
XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


@router.get("")
async def get_bills(username: str = Depends(get_current_user)):
    """获取当前用户已保存的全部月度账单（按月份倒序）"""
    data = await load_bills(username)
    return {
        "status": "success",
        "total": len(data),
        "data": data,
        "timestamp": datetime.now().isoformat(),
    }


@router.post("/upload")
async def upload_bill(
    file: UploadFile = File(...),
    username: str = Depends(get_current_user),
):
    """上传账单报告截图，OCR 解析后按当前用户与月份覆盖保存（长图版截图同时覆盖该月每日收支）"""
    if not (file.content_type or "").startswith("image/"):
        raise HTTPException(status_code=400, detail="请上传图片文件")
    content = await file.read(MAX_UPLOAD_BYTES + 1)
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="图片不能超过 10MB")
    try:
        data, days, warnings = await asyncio.to_thread(parse_bill, content)
    except BillParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    await save_bill(username, data["month"], data, (file.filename or "")[:255] or None)
    if days:
        await save_bill_days(username, days, replace_month=data["month"])
    message = f"已解析并保存 {data['month']} 账单"
    return {
        "status": "success",
        "message": f"{message}及 {len(days)} 天的每日收支" if days else message,
        "data": data,
        "days": len(days),
        "warnings": warnings,
        "timestamp": datetime.now().isoformat(),
    }


@router.get("/daily")
async def get_bill_days(username: str = Depends(get_current_user)):
    """获取当前用户每日收支（按日期升序）"""
    data = await load_bill_days(username)
    return {
        "status": "success",
        "total": len(data),
        "data": data,
        "timestamp": datetime.now().isoformat(),
    }


@router.get("/export")
async def export_bills(username: str = Depends(get_current_user)):
    """导出当前用户全部账单（含每日明细）为 Excel"""
    bills = await load_bills(username)
    days = await load_bill_days(username)
    content = await asyncio.to_thread(build_workbook, bills, days)
    filename = quote(f"账单记录_{datetime.now():%Y%m%d}.xlsx")
    return Response(
        content=content,
        media_type=XLSX_TYPE,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{filename}"},
    )


@router.post("/import")
async def import_bills(
    file: UploadFile = File(...),
    username: str = Depends(get_current_user),
):
    """导入 Excel：按当前用户覆盖【月度汇总】与【每日明细】"""
    content = await file.read(MAX_EXCEL_BYTES + 1)
    if len(content) > MAX_EXCEL_BYTES:
        raise HTTPException(status_code=413, detail="Excel 文件不能超过 5MB")
    if not content.startswith(b"PK"):
        raise HTTPException(status_code=400, detail="请上传 .xlsx 格式的 Excel 文件")
    try:
        bills, days, warnings = await asyncio.to_thread(parse_workbook, content)
    except BillImportError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    source = (file.filename or "")[:255] or None
    for bill in bills:
        await save_bill(username, bill["month"], bill["data"], source)
    await save_bill_days(username, days)
    months = [bill["month"] for bill in bills]
    return {
        "status": "success",
        "message": f"已导入 {len(months)} 个月份的账单、{len(days)} 天的每日明细",
        "months": months,
        "days": len(days),
        "warnings": warnings,
        "timestamp": datetime.now().isoformat(),
    }


@router.delete("/{month}")
async def remove_bill(
    month: str,
    username: str = Depends(get_current_user),
):
    if not (len(month) == 7 and month[4] == "-" and month[:4].isdigit() and month[5:].isdigit()):
        raise HTTPException(status_code=400, detail="月份格式应为 YYYY-MM")
    if not await delete_bill(username, month):
        raise HTTPException(status_code=404, detail="账单不存在")
    return {"status": "success", "message": f"已删除 {month} 账单"}
