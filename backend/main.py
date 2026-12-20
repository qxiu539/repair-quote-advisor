"""FastAPI application for Repair Quote Verification & Residual Value Decision."""

from __future__ import annotations

import json
import logging
import uuid
import warnings
from io import BytesIO
from contextlib import asynccontextmanager
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError

from .config import (
    CATEGORIES,
    CATEGORY_DEFAULT_LIFE_YEARS,
    DEFAULT_DEMO_MODE,
    FRONTEND_DIR,
    MAX_IMAGE_PIXELS,
    MAX_UPLOAD_BYTES,
    SAMPLES_DIR,
    UPLOADS_DIR,
    get_demo_presets,
)
from .database import (
    delete_record,
    fetch_reference_prices,
    get_record_raw,
    init_db,
    list_records,
    save_assessment_record,
)
from .engine import SUGGESTION_LABELS, run_assessment
from .ocr import parse_quote_image
from .schemas import (
    AssessRequest,
    AssessmentResponse,
    ItemInput,
    ParsedQuoteResponse,
    QuoteLineItemInput,
    RecordSummary,
    ReferencePriceItem,
)

logger = logging.getLogger(__name__)
SUPPORTED_IMAGE_FORMATS = {
    "PNG": ("image/png", ".png"),
    "JPEG": ("image/jpeg", ".jpg"),
    "WEBP": ("image/webp", ".webp"),
}


async def _read_and_validate_upload(file: UploadFile) -> tuple[bytes, str, str]:
    """Read a bounded upload and return bytes, verified MIME type, and suffix."""
    chunks: list[bytes] = []
    total = 0
    while True:
        chunk = await file.read(min(64 * 1024, MAX_UPLOAD_BYTES + 1 - total))
        if not chunk:
            break
        total += len(chunk)
        if total > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="图片超过允许的文件大小")
        chunks.append(chunk)

    image_bytes = b"".join(chunks)
    if not image_bytes:
        raise HTTPException(status_code=422, detail="上传的图片为空")

    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(image_bytes)) as image:
                image_format = (image.format or "").upper()
                width, height = image.size
                image.verify()
    except (UnidentifiedImageError, OSError, SyntaxError, Image.DecompressionBombError, Image.DecompressionBombWarning) as exc:
        raise HTTPException(status_code=422, detail="图片文件无效或已损坏") from exc

    if image_format not in SUPPORTED_IMAGE_FORMATS:
        raise HTTPException(status_code=415, detail="仅支持 PNG、JPEG 和 WebP 图片")
    if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
        raise HTTPException(status_code=413, detail="图片像素总数超过允许上限")

    mime_type, suffix = SUPPORTED_IMAGE_FORMATS[image_format]
    return image_bytes, mime_type, suffix


@asynccontextmanager
async def lifespan(_app: FastAPI):
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    init_db()
    yield


app = FastAPI(
    title="维修报价核查与物品残值决策",
    description="拍一张维修报价单，逐项对照参考价格区间、按直线折旧估算残值，给出修/砍价/换新结论与核实话术。",
    version="0.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health_check() -> dict[str, object]:
    return {
        "status": "ok",
        "demo_mode_default": DEFAULT_DEMO_MODE,
        "categories": CATEGORIES,
        "default_life_years": CATEGORY_DEFAULT_LIFE_YEARS,
    }


@app.get("/api/presets")
def api_presets() -> dict[str, object]:
    return {
        "demo_mode_default": DEFAULT_DEMO_MODE,
        "categories": CATEGORIES,
        "default_life_years": CATEGORY_DEFAULT_LIFE_YEARS,
        "presets": get_demo_presets(),
    }


@app.post("/api/quote/parse", response_model=ParsedQuoteResponse)
async def api_parse_quote(
    file: Optional[UploadFile] = File(default=None),
    demo_mode: bool = Form(default=DEFAULT_DEMO_MODE),
    preset_id: Optional[str] = Form(default=None),
) -> ParsedQuoteResponse:
    raw_image_path = ""
    image_bytes: bytes | None = None
    filename: str | None = None
    mime_type = "image/png"

    if file is not None:
        filename = file.filename or "upload"
        try:
            image_bytes, mime_type, suffix = await _read_and_validate_upload(file)
        finally:
            await file.close()
        saved_name = f"{uuid.uuid4().hex}{suffix}"
        UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
        saved_path = UPLOADS_DIR / saved_name
        saved_path.write_bytes(image_bytes)
        raw_image_path = f"/uploads/{saved_name}"

    return await parse_quote_image(
        image_bytes=image_bytes,
        mime_type=mime_type,
        filename=filename,
        raw_image_path=raw_image_path,
        demo_mode=demo_mode,
        preset_id=preset_id,
    )


@app.post("/api/assess", response_model=AssessmentResponse)
def api_assess(payload: AssessRequest) -> AssessmentResponse:
    references = fetch_reference_prices(category=payload.item.category)
    assessment = run_assessment(
        item=payload.item,
        quote_items=payload.quote_items,
        references=references,
        raw_image_path=payload.raw_image_path,
        declared_total_amount=payload.total_amount,
    )

    if payload.save_record:
        try:
            record_id, created_at = save_assessment_record(
                item_data=assessment.item,
                raw_image_path=payload.raw_image_path,
                total_amount=assessment.decision.total_quote_amount,
                quote_items=[qi.model_dump() for qi in assessment.quote_items],
                decision=assessment.decision.model_dump(),
                depreciation=assessment.depreciation.model_dump(),
                assessment_snapshot=assessment.model_dump(),
                record_id=payload.record_id,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail="评估记录不存在") from exc
        assessment.record_id = record_id
        assessment.created_at = created_at

    return assessment


@app.get("/api/references", response_model=list[ReferencePriceItem])
def api_references(
    category: Optional[str] = Query(default=None, description="按品类筛选参考价目表"),
) -> list[ReferencePriceItem]:
    rows = fetch_reference_prices(category=category)
    return [ReferencePriceItem(**row) for row in rows]


@app.get("/api/records", response_model=list[RecordSummary])
def api_records(limit: int = Query(default=50, ge=1, le=200)) -> list[RecordSummary]:
    rows = list_records(limit=limit)
    summaries: list[RecordSummary] = []
    for row in rows:
        ratio = float(row["repair_to_residual_ratio"])
        summaries.append(
            RecordSummary(
                id=int(row["id"]),
                created_at=str(row["created_at"]),
                item_name=str(row["item_name"]),
                category=str(row["category"]),
                total_amount=float(row["total_amount"]),
                residual_value=float(row["residual_value"]),
                repair_to_residual_ratio=ratio,
                repair_to_residual_percent=round(ratio * 100),
                suggestion=row["suggestion"],
                suggestion_label=SUGGESTION_LABELS.get(row["suggestion"], row["suggestion"]),
                rule_id=str(row["rule_id"]),
                estimated_overpay=float(row["estimated_overpay"]),
                reason=str(row["reason"]),
            )
        )
    return summaries


@app.get("/api/records/{record_id}", response_model=AssessmentResponse)
def api_record_detail(record_id: int) -> AssessmentResponse:
    raw = get_record_raw(record_id)
    if raw is None:
        raise HTTPException(status_code=404, detail="评估记录不存在")

    if raw.get("assessment_snapshot"):
        try:
            return AssessmentResponse.model_validate(json.loads(raw["assessment_snapshot"]))
        except (json.JSONDecodeError, ValueError, TypeError) as exc:
            logger.warning(
                "评估记录快照无效，使用兼容重算路径 record_id=%s exception_type=%s",
                record_id,
                type(exc).__name__,
            )

    item_input = ItemInput(**raw["item"])
    quote_items = [QuoteLineItemInput(**qi) for qi in raw["quote_items"]]
    references = fetch_reference_prices(category=item_input.category)
    return run_assessment(
        item=item_input,
        quote_items=quote_items,
        references=references,
        raw_image_path=str(raw["raw_image_path"]),
        declared_total_amount=float(raw["total_amount"]),
        record_id=int(raw["record_id"]),
        created_at=str(raw["created_at"]),
    )


@app.delete("/api/records/{record_id}")
def api_delete_record(record_id: int) -> dict[str, object]:
    deleted = delete_record(record_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="评估记录不存在")
    return {"deleted": True, "id": record_id}


# Static mounts for sample images, uploaded receipts, and native frontend assets
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
FRONTEND_DIR.mkdir(parents=True, exist_ok=True)

app.mount("/samples", StaticFiles(directory=str(SAMPLES_DIR)), name="samples")
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")
app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(str(FRONTEND_DIR / "index.html"))
