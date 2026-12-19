"""FastAPI application for Repair Quote Verification & Residual Value Decision."""

from __future__ import annotations

import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .config import (
    CATEGORIES,
    CATEGORY_DEFAULT_LIFE_YEARS,
    DEFAULT_DEMO_MODE,
    FRONTEND_DIR,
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

    if file is not None and file.filename:
        filename = file.filename
        mime_type = file.content_type or "image/png"
        image_bytes = await file.read()
        if image_bytes:
            suffix = Path(filename).suffix.lower() or ".png"
            if suffix not in {".png", ".jpg", ".jpeg", ".webp"}:
                suffix = ".png"
            saved_name = f"{uuid.uuid4().hex[:12]}{suffix}"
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
    )

    if payload.save_record:
        record_id, created_at = save_assessment_record(
            item_data=assessment.item,
            raw_image_path=payload.raw_image_path,
            total_amount=assessment.decision.total_quote_amount,
            quote_items=[qi.model_dump() for qi in assessment.quote_items],
            decision=assessment.decision.model_dump(),
            depreciation=assessment.depreciation.model_dump(),
            record_id=payload.record_id,
        )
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

    item_input = ItemInput(**raw["item"])
    quote_items = [QuoteLineItemInput(**qi) for qi in raw["quote_items"]]
    references = fetch_reference_prices(category=item_input.category)
    return run_assessment(
        item=item_input,
        quote_items=quote_items,
        references=references,
        raw_image_path=str(raw["raw_image_path"]),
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
