from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response

from schemas.yield_schema import YieldExportRequest, YieldPriceRequest
from services.yield_insurance.export import pricing_workbook
from services.yield_insurance.ingestion import MAX_UPLOAD_BYTES, parse_upload, template_csv
from services.yield_insurance.pricing import price_portfolio
from utils.auth import get_current_user

router = APIRouter(
    prefix="/api/yield-insurance",
    tags=["yield-insurance"],
    responses={404: {"description": "Not found"}},
)


@router.get("/template")
async def download_template(current_user: dict = Depends(get_current_user)):
    return Response(
        content=template_csv(),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=yield_history_template.csv"},
    )


@router.post("/parse")
async def parse_yield_file(
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user),
):
    content = await file.read()
    if len(content) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=400, detail="The file is larger than 15 MB.")
    try:
        return await run_in_threadpool(parse_upload, file.filename or "upload.csv", content)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Could not read the yield file: {exc}") from exc


@router.post("/price")
async def price_yield_product(
    request: YieldPriceRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        payload = request.model_dump() if hasattr(request, "model_dump") else request.dict()
        return await run_in_threadpool(price_portfolio, payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.post("/export")
async def export_yield_pricing(
    request: YieldExportRequest,
    current_user: dict = Depends(get_current_user),
):
    try:
        content = await run_in_threadpool(pricing_workbook, request.portfolio)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return Response(
        content=content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": "attachment; filename=yield_pricing_appendix.xlsx"},
    )
