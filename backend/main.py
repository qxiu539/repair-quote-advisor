"""FastAPI application for Repair Quote Verification & Residual Value Decision."""

from __future__ import annotations

import json
import logging
import os
import re
import time
import uuid
import warnings
from contextlib import asynccontextmanager, closing
from datetime import datetime
from io import BytesIO

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.trustedhost import TrustedHostMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, UnidentifiedImageError

from . import database as db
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
    AssessmentResponse,
    AssessRequest,
    ItemInput,
    ParsedQuoteResponse,
    QuoteLineItemInput,
    RecordSummary,
    ReferencePriceItem,
)
from .services import router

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
    except (
        UnidentifiedImageError,
        OSError,
        SyntaxError,
        Image.DecompressionBombError,
        Image.DecompressionBombWarning,
    ) as exc:
        raise HTTPException(status_code=422, detail="图片文件无效或已损坏") from exc

    if image_format not in SUPPORTED_IMAGE_FORMATS:
        raise HTTPException(status_code=415, detail="仅支持 PNG、JPEG 和 WebP 图片")
    if width <= 0 or height <= 0 or width * height > MAX_IMAGE_PIXELS:
        raise HTTPException(status_code=413, detail="图片像素总数超过允许上限")

    mime_type, suffix = SUPPORTED_IMAGE_FORMATS[image_format]
    try:
        with Image.open(BytesIO(image_bytes)) as img:
            img.load()
    except (OSError, ValueError):
        raise HTTPException(422, "图片解码失败，请重新拍摄")
    return image_bytes, mime_type, suffix


@asynccontextmanager
async def lifespan(_app: FastAPI):
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    init_db()
    cleanup()
    yield


app = FastAPI(
    title="修查查 · AI 维修避坑与消费决策助手",
    description="拍一张维修报价单，逐项对照参考价格区间、按直线折旧估算残值，给出修/砍价/换新结论与核实话术。",
    version="2.0",
    lifespan=lifespan,
)

def _get_allowed_hosts() -> list[str]:
    if os.getenv("ALLOW_LAN_ACCESS", "false").strip().lower() in {"1", "true", "yes", "on"}:
        return ["*"]
    raw = os.getenv("ALLOWED_HOSTS", "").strip()
    if raw:
        return [host.strip() for host in raw.split(",") if host.strip()]
    return ["localhost", "127.0.0.1", "testserver"]


app.include_router(router)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=_get_allowed_hosts())


@app.middleware("http")
async def local_only(request, call_next):
    from urllib.parse import urlsplit

    from fastapi.responses import JSONResponse

    origin = request.headers.get("origin")
    if origin and urlsplit(origin).netloc != request.headers.get("host"):
        return JSONResponse({"detail": "请从本机页面访问"}, status_code=403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    return response


def cleanup(single=None):
    with closing(db.get_connection()) as conn, conn:
        paths = {r[0] for r in conn.execute("SELECT raw_image_path FROM quotes")}
    for p in UPLOADS_DIR.iterdir():
        if not re.fullmatch(r"[0-9a-f]{12,32}\.(?:jpg|png|webp|jpeg)", p.name):
            continue
        url = "/uploads/" + p.name
        if url in paths or p.is_symlink():
            continue
        if url == single or (not single and time.time() - p.stat().st_mtime > 86400):
            p.unlink(missing_ok=True)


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
        "ai": bool(os.getenv("OPENAI_API_KEY") or os.getenv("GEMINI_API_KEY")),
    }


@app.post("/api/quote/parse", response_model=ParsedQuoteResponse)
async def api_parse_quote(
    file: UploadFile | None = File(default=None),
    demo_mode: bool = Form(default=DEFAULT_DEMO_MODE),
    preset_id: str | None = Form(default=None),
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

    parsed = await parse_quote_image(
        image_bytes=image_bytes,
        mime_type=mime_type,
        filename=filename,
        raw_image_path=raw_image_path,
        demo_mode=demo_mode,
        preset_id=preset_id,
    )
    return parsed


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

    if payload.save_record and not payload.demo and not assessment.needs_manual_review:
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
    category: str | None = Query(default=None, description="按品类筛选参考价目表"),
) -> list[ReferencePriceItem]:
    rows = fetch_reference_prices(category=category)
    return [ReferencePriceItem(**row) for row in rows]


@app.get("/api/records", response_model=list[RecordSummary])
def api_records(limit: int = Query(default=50, ge=1, le=200)) -> list[RecordSummary]:
    rows = list_records(limit=limit)
    summaries: list[RecordSummary] = []
    for row in rows:
        if row["legacy"]:
            decision = api_record_detail(int(row["id"])).decision
            row.update(
                suggestion=decision.suggestion,
                reason=decision.reason,
                rule_id=decision.rule_id,
                total_amount=decision.total_quote_amount,
                repair_to_residual_ratio=decision.repair_to_residual_ratio,
            )
        ratio = float(row["repair_to_residual_ratio"])
        summaries.append(
            RecordSummary(
                id=int(row["id"]),
                created_at=str(row["created_at"]),
                item_name=str(row["item_name"]),
                category=str(row["category"]),
                total_amount=row["total_amount"],
                residual_value=float(row["residual_value"]),
                repair_to_residual_ratio=ratio,
                repair_to_residual_percent=round(ratio * 100),
                suggestion=row["suggestion"],
                suggestion_label=SUGGESTION_LABELS.get(
                    row["suggestion"], row["suggestion"]
                ),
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
            snapshot = json.loads(raw["assessment_snapshot"])
            if "coverage" in snapshot:
                return AssessmentResponse.model_validate(snapshot)
        except (json.JSONDecodeError, ValueError, TypeError) as exc:
            logger.warning(
                "评估记录快照无效，使用兼容重算路径 record_id=%s exception_type=%s",
                record_id,
                type(exc).__name__,
            )

    item_input = ItemInput(**raw["item"])
    unclear = False
    for qi in raw["quote_items"]:
        if qi["amount"] == 0 and qi["confidence"] < 0.7:
            qi.update(amount=None, unit_price=None)
            unclear = True
    quote_items = [QuoteLineItemInput(**qi) for qi in raw["quote_items"]]
    references = fetch_reference_prices(category=item_input.category)
    result = run_assessment(
        ref_date=datetime.fromisoformat(raw["created_at"]).date(),
        item=item_input,
        quote_items=quote_items,
        references=references,
        raw_image_path=str(raw["raw_image_path"]),
        declared_total_amount=None
        if unclear and not raw["total_amount"]
        else float(raw["total_amount"]),
        record_id=int(raw["record_id"]),
        created_at=str(raw["created_at"]),
    )

    result.legacy = True
    result.warnings.append("旧记录仅保留原决策，分项按现有演示参考重建。")
    if not result.needs_manual_review:
        with closing(db.get_connection()) as conn, conn:
            old = conn.execute(
                "SELECT * FROM assessments WHERE id=?", (record_id,)
            ).fetchone()
        for k in (
            "rule_id",
            "suggestion",
            "reason",
            "estimated_overpay",
            "repair_to_residual_ratio",
        ):
            setattr(result.decision, k, old[k])
        result.decision.suggestion_label = SUGGESTION_LABELS[old["suggestion"]]
        result.decision.repair_to_residual_percent = round(
            old["repair_to_residual_ratio"] * 100
        )
        result.family_summary = "旧记录 · " + old["reason"]
    return result


@app.delete("/api/records/{record_id}")
def api_delete_record(record_id: int) -> dict[str, object]:
    old = get_record_raw(record_id)
    deleted = delete_record(record_id)
    if deleted and old["raw_image_path"].startswith("/uploads/"):
        cleanup(old["raw_image_path"])
    if not deleted:
        raise HTTPException(status_code=404, detail="评估记录不存在")
    return {"deleted": True, "id": record_id}


# Static mounts for sample images, uploaded receipts, and native frontend assets
SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
FRONTEND_DIR.mkdir(parents=True, exist_ok=True)

app.mount("/samples", StaticFiles(directory=str(SAMPLES_DIR)), name="samples")


@app.get("/uploads/{name}")
def original(name: str):
    p = UPLOADS_DIR / name
    if (
        not re.fullmatch(r"[0-9a-f]{12,32}\.(?:jpg|png|webp|jpeg)", name)
        or p.is_symlink()
        or not p.is_file()
    ):
        raise HTTPException(404)
    return FileResponse(p, headers={"Cross-Origin-Resource-Policy": "same-origin"})


app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/standard")
@app.get("/senior")
@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(str(FRONTEND_DIR / "index.html"))
