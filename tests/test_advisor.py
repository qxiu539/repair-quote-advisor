"""Automated acceptance tests for all six specification modules."""

from __future__ import annotations

from datetime import date
from io import BytesIO
from pathlib import Path
import asyncio
import sqlite3

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import config, database, main, ocr
from backend.engine import calculate_depreciation, evaluate_decision, run_assessment
from backend.main import app
from backend.ocr import _extract_json_payload
from backend.schemas import ItemInput, QuoteLineItemInput


@pytest.fixture()
def test_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    test_db = tmp_path / "test_repair.db"
    monkeypatch.setattr(database, "DB_PATH", test_db)
    monkeypatch.setattr(config, "DB_PATH", test_db)
    monkeypatch.setattr(main, "UPLOADS_DIR", tmp_path / "uploads")
    database.init_db(test_db)
    with TestClient(app) as client:
        yield client


def test_reference_prices_seeded_with_basis_and_updated_at(test_client: TestClient):
    resp = test_client.get("/api/references")
    assert resp.status_code == 200
    rows = resp.json()
    assert 30 <= len(rows) <= 45

    categories = {r["category"] for r in rows}
    assert categories == {"空调", "洗衣机", "热水器", "冰箱", "油烟机"}
    for row in rows:
        assert row["basis"]
        assert row["updated_at"]
        assert row["low"] <= row["high"]

    ac_resp = test_client.get("/api/references", params={"category": "空调"})
    assert ac_resp.status_code == 200
    assert len(ac_resp.json()) >= 5


def test_demo_case_1_ac_replace_exact_numbers(test_client: TestClient):
    """Spec Section 6 Case 1: 1200 quote, 1400 residual, 86%, 500 overpay, replace."""
    today = date(2026, 12, 18)
    refs = database.fetch_reference_prices("空调")
    result = run_assessment(
        item=ItemInput(
            name="客厅空调",
            category="空调",
            purchase_date=date.fromisoformat(config.years_ago_iso(6.0, today)),
            purchase_price=3500,
            expected_life_years=10,
            repair_count=1,
        ),
        quote_items=[
            QuoteLineItemInput(name="加氟", quantity=1, unit_price=800, amount=800, confidence=0.96),
            QuoteLineItemInput(name="上门费", quantity=1, unit_price=100, amount=100, confidence=0.98),
            QuoteLineItemInput(name="高空作业", quantity=1, unit_price=300, amount=300, confidence=0.95),
        ],
        references=refs,
        ref_date=today,
    )

    assert result.depreciation.age_years == 6.0
    assert result.depreciation.residual_value == 1400.0
    assert result.depreciation.remaining_years == 4.0

    assert result.decision.total_quote_amount == 1200.0
    assert result.decision.repair_to_residual_percent == 86
    assert result.decision.suggestion == "replace"
    assert result.decision.rule_id == "R1"
    assert result.decision.estimated_overpay == 500.0

    # All three items matched; two suspicious, one normal
    verdicts = {qi.name: (qi.matched, qi.verdict, qi.overpay) for qi in result.quote_items}
    assert verdicts["加氟"] == (True, "suspicious", 400.0)
    assert verdicts["上门费"] == (True, "normal", 0.0)
    assert verdicts["高空作业"] == (True, "suspicious", 100.0)

    # Module 5: scripts must contain concrete item names and reference ranges
    joined_scripts = "\n".join(result.abnormal_item_scripts)
    assert "加氟" in joined_scripts and "200" in joined_scripts and "400" in joined_scripts
    assert "高空作业" in joined_scripts and "100" in joined_scripts and "200" in joined_scripts
    assert len(result.acceptance_checklist) >= 4
    assert "建议换新" in result.family_summary
    assert "1200" in result.family_summary and "1400" in result.family_summary and "500" in result.family_summary


def test_demo_case_2_washer_repair_exact_numbers(test_client: TestClient):
    """Spec Section 6 Case 2: 300 quote, 1500 residual, 20%, repair (with item still flagged)."""
    today = date(2026, 12, 18)
    refs = database.fetch_reference_prices("洗衣机")
    result = run_assessment(
        item=ItemInput(
            name="阳台滚筒洗衣机",
            category="洗衣机",
            purchase_date=date.fromisoformat(config.years_ago_iso(4.0, today)),
            purchase_price=2500,
            expected_life_years=10,
        ),
        quote_items=[
            QuoteLineItemInput(name="更换排水阀", quantity=1, unit_price=300, amount=300, confidence=0.97),
        ],
        references=refs,
        ref_date=today,
    )

    assert result.depreciation.age_years == 4.0
    assert result.depreciation.residual_value == 1500.0
    assert result.depreciation.remaining_years == 6.0

    assert result.decision.total_quote_amount == 300.0
    assert result.decision.repair_to_residual_percent == 20
    assert result.decision.suggestion == "repair"
    assert result.decision.rule_id == "R3"
    # Even when overall verdict is repair, over-range line item must be highlighted
    assert result.quote_items[0].verdict == "suspicious"
    assert result.quote_items[0].overpay == 100.0
    assert result.decision.estimated_overpay == 100.0


def test_unknown_item_never_fabricates_reference_range(test_client: TestClient):
    today = date(2026, 12, 18)
    refs = database.fetch_reference_prices("空调")
    result = run_assessment(
        item=ItemInput(
            name="卧室空调",
            category="空调",
            purchase_date=date.fromisoformat(config.years_ago_iso(3.0, today)),
            purchase_price=3000,
            expected_life_years=10,
        ),
        quote_items=[
            QuoteLineItemInput(name="主板防潮镀膜特殊服务", quantity=1, unit_price=280, amount=280),
        ],
        references=refs,
        ref_date=today,
    )

    qi = result.quote_items[0]
    assert qi.matched is False
    assert qi.verdict == "unknown"
    assert qi.ref_range is None
    assert qi.overpay == 0.0
    assert result.decision.estimated_overpay == 0.0
    assert any("待核实" in s for s in result.abnormal_item_scripts)


def test_decision_rule_boundaries():
    """Verify exact boundary behavior for R1, R2, R3, R4 without floating-point jitter."""
    today = date(2026, 12, 18)

    # residual = 1000, remaining = 5.0
    dep_mid = calculate_depreciation(
        ItemInput(
            name="测试设备",
            category="空调",
            purchase_date=date.fromisoformat(config.years_ago_iso(5.0, today)),
            purchase_price=2000,
            expected_life_years=10,
        ),
        ref_date=today,
    )
    assert dep_mid.residual_value == 1000.0
    assert dep_mid.remaining_years == 5.0

    # Exact 60% -> R1 replace
    d1 = evaluate_decision(total_amount=600, estimated_overpay=0, depreciation=dep_mid, category="空调")
    assert d1.rule_id == "R1" and d1.suggestion == "replace"

    # 59.9% -> R4 negotiate
    d_neg = evaluate_decision(total_amount=599, estimated_overpay=0, depreciation=dep_mid, category="空调")
    assert d_neg.rule_id == "R4" and d_neg.suggestion == "negotiate"

    # Exact 30% & remaining >= 2 -> R3 repair
    d3 = evaluate_decision(total_amount=300, estimated_overpay=0, depreciation=dep_mid, category="空调")
    assert d3.rule_id == "R3" and d3.suggestion == "repair"

    # 30.1% & remaining >= 2 -> R4 negotiate
    d4 = evaluate_decision(total_amount=301, estimated_overpay=0, depreciation=dep_mid, category="空调")
    assert d4.rule_id == "R4" and d4.suggestion == "negotiate"

    # Remaining < 2 years (1.0 yr) & quote > 30% (35%) -> R2 replace
    dep_old = calculate_depreciation(
        ItemInput(
            name="老空调",
            category="空调",
            purchase_date=date.fromisoformat(config.years_ago_iso(9.0, today)),
            purchase_price=2000,
            expected_life_years=10,
        ),
        ref_date=today,
    )
    assert dep_old.residual_value == 200.0
    assert dep_old.remaining_years == 1.0

    d2 = evaluate_decision(total_amount=70, estimated_overpay=0, depreciation=dep_old, category="空调")
    assert d2.rule_id == "R2" and d2.suggestion == "replace"

    # Floor at 10% even when age > expected_life
    dep_floor = calculate_depreciation(
        ItemInput(
            name="超龄空调",
            category="空调",
            purchase_date=date.fromisoformat(config.years_ago_iso(14.0, today)),
            purchase_price=3000,
            expected_life_years=10,
        ),
        ref_date=today,
    )
    assert dep_floor.residual_value == 300.0
    assert dep_floor.remaining_years == 0.0


def test_parse_all_three_sample_images_and_fallback(test_client: TestClient, monkeypatch: pytest.MonkeyPatch):
    samples = [
        ("sample_ac_replace.png", 3, 1200.0, False),
        ("sample_washer_repair.png", 1, 300.0, False),
        ("sample_blurry_quote.png", 2, None, True),
    ]
    for fname, expected_count, expected_total, needs_manual in samples:
        sample_path = config.SAMPLES_DIR / fname
        assert sample_path.exists()
        with sample_path.open("rb") as f:
            resp = test_client.post(
                "/api/quote/parse",
                files={"file": (fname, f, "image/png")},
                data={"demo_mode": "true"},
            )
        assert resp.status_code == 200
        body = resp.json()
        assert body["mode"] == "demo"
        assert len(body["items"]) == expected_count
        assert body["total_amount"] == expected_total
        assert body["needs_manual_entry"] is needs_manual

    # AI mode with no API key must degrade gracefully without crashing
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    sample_path = config.SAMPLES_DIR / "sample_ac_replace.png"
    with sample_path.open("rb") as f:
        resp = test_client.post(
            "/api/quote/parse",
            files={"file": ("sample_ac_replace.png", f, "image/png")},
            data={"demo_mode": "false"},
        )
    assert resp.status_code == 200
    body = resp.json()
    assert body["mode"] == "fallback"
    assert body["needs_manual_entry"] is True
    assert body["warning"]

    # JSON extraction handles fenced markdown cleanly
    extracted = _extract_json_payload('```json\n{"total_amount": 300, "items": []}\n```')
    assert extracted["total_amount"] == 300


def test_records_persistence_and_inplace_update(test_client: TestClient):
    payload = {
        "item": {
            "name": "客厅空调",
            "category": "空调",
            "purchase_date": config.years_ago_iso(6.0),
            "purchase_price": 3500,
            "expected_life_years": 10,
            "repair_count": 1,
        },
        "quote_items": [
            {"name": "加氟", "description": "", "quantity": 1, "unit_price": 800, "amount": 800, "confidence": 0.96},
            {"name": "上门费", "description": "", "quantity": 1, "unit_price": 100, "amount": 100, "confidence": 0.98},
            {"name": "高空作业", "description": "", "quantity": 1, "unit_price": 300, "amount": 300, "confidence": 0.95},
        ],
        "raw_image_path": "/samples/sample_ac_replace.png",
        "save_record": True,
    }
    resp1 = test_client.post("/api/assess", json=payload)
    assert resp1.status_code == 200
    data1 = resp1.json()
    record_id = data1["record_id"]
    assert record_id is not None
    assert data1["decision"]["suggestion"] == "replace"

    # Update in-place (simulate user lowering quote to 300)
    payload["record_id"] = record_id
    payload["quote_items"] = [
        {"name": "加氟", "description": "", "quantity": 1, "unit_price": 300, "amount": 300, "confidence": 1.0}
    ]
    resp2 = test_client.post("/api/assess", json=payload)
    assert resp2.status_code == 200
    data2 = resp2.json()
    assert data2["record_id"] == record_id
    assert data2["decision"]["suggestion"] == "repair"

    # List should contain only 1 record with updated conclusion
    records = test_client.get("/api/records").json()
    assert len(records) == 1
    assert records[0]["id"] == record_id
    assert records[0]["suggestion"] == "repair"

    # Detail retrieval returns full assessment
    detail = test_client.get(f"/api/records/{record_id}").json()
    assert detail["record_id"] == record_id
    assert detail["decision"]["total_quote_amount"] == 300.0
    assert len(detail["acceptance_checklist"]) >= 4

    # Delete works
    del_resp = test_client.delete(f"/api/records/{record_id}")
    assert del_resp.status_code == 200
    assert test_client.get("/api/records").json() == []


def _assessment_payload(**overrides):
    payload = {
        "item": {
            "name": "客厅空调",
            "category": "空调",
            "purchase_date": config.years_ago_iso(3.0),
            "purchase_price": 3000,
            "expected_life_years": 10,
        },
        "quote_items": [
            {"name": "上门费", "quantity": 1, "unit_price": 100, "amount": 100}
        ],
        "save_record": False,
    }
    payload.update(overrides)
    return payload


def test_assess_total_amount_and_line_item_mismatch(test_client: TestClient):
    response = test_client.post("/api/assess", json=_assessment_payload())
    assert response.status_code == 200
    body = response.json()
    assert body["decision"]["total_quote_amount"] == 100
    assert body["declared_total_amount"] is None
    assert body["line_items_total_amount"] == 100
    assert body["totals_match"] is True
    assert body["needs_manual_review"] is False

    response = test_client.post(
        "/api/assess", json=_assessment_payload(total_amount=250)
    )
    assert response.status_code == 200
    body = response.json()
    assert body["decision"]["total_quote_amount"] == 250
    assert body["line_items_total_amount"] == 100
    assert body["total_amount_difference"] == 150
    assert body["totals_match"] is False
    assert body["needs_manual_review"] is True
    assert body["warnings"]

    boundary = test_client.post(
        "/api/assess", json=_assessment_payload(total_amount=100.01)
    ).json()
    assert boundary["totals_match"] is True
    assert boundary["needs_manual_review"] is False

    over_boundary = test_client.post(
        "/api/assess", json=_assessment_payload(total_amount=100.02)
    ).json()
    assert over_boundary["totals_match"] is False


def test_line_item_unit_price_mismatch_requires_review(test_client: TestClient):
    response = test_client.post(
        "/api/assess",
        json=_assessment_payload(
            quote_items=[
                {"name": "上门费", "quantity": 2, "unit_price": 100, "amount": 150}
            ]
        ),
    )
    assert response.status_code == 200
    body = response.json()
    assert body["quote_items"][0]["amount_mismatch"] is True
    assert body["quote_items"][0]["needs_review"] is True
    assert body["needs_manual_review"] is True
    assert any("单价乘以数量" in warning for warning in body["warnings"])


@pytest.mark.parametrize(
    "quote_item",
    [
        {"name": "   ", "quantity": 1, "amount": 5},
        {"name": "项目", "quantity": 0, "amount": 5},
        {"name": "项目", "quantity": 1, "amount": -1},
        {"name": "项目", "quantity": 1, "amount": "Infinity"},
    ],
)
def test_invalid_quote_item_values_are_rejected(quote_item: dict, test_client: TestClient):
    response = test_client.post(
        "/api/assess", json=_assessment_payload(quote_items=[quote_item])
    )
    assert response.status_code == 422


def _image_bytes(image_format: str = "PNG", size: tuple[int, int] = (2, 2)) -> bytes:
    stream = BytesIO()
    Image.new("RGB", size, color="white").save(stream, format=image_format)
    return stream.getvalue()


def test_upload_validation_uses_image_content_not_client_mime(
    test_client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    upload_dir = tmp_path / "uploads"
    monkeypatch.setattr(main, "UPLOADS_DIR", upload_dir)
    response = test_client.post(
        "/api/quote/parse",
        files={"file": ("invoice.txt", _image_bytes("JPEG"), "text/plain")},
        data={"demo_mode": "true"},
    )
    assert response.status_code == 200
    upload_path = response.json()["raw_image_path"]
    assert upload_path.endswith(".jpg")
    assert (upload_dir / upload_path.rsplit("/", 1)[-1]).exists()


def test_upload_passes_verified_mime_type_to_ocr(
    test_client: TestClient, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    observed: dict[str, str] = {}

    async def capture_parse(**kwargs):
        observed["mime_type"] = kwargs["mime_type"]
        return ocr.ParsedQuoteResponse(mode="fallback", needs_manual_entry=True)

    monkeypatch.setattr(main, "parse_quote_image", capture_parse)
    monkeypatch.setattr(main, "UPLOADS_DIR", tmp_path / "uploads")
    response = test_client.post(
        "/api/quote/parse",
        files={"file": ("receipt.webp", _image_bytes("PNG"), "image/webp")},
        data={"demo_mode": "false"},
    )
    assert response.status_code == 200
    assert observed["mime_type"] == "image/png"


def test_upload_rejects_empty_corrupt_unsupported_and_oversized_images(
    test_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    empty = test_client.post(
        "/api/quote/parse",
        files={"file": ("empty.png", b"", "image/png")},
        data={"demo_mode": "true"},
    )
    assert empty.status_code == 422

    corrupt = test_client.post(
        "/api/quote/parse",
        files={"file": ("corrupt.png", b"not an image", "image/png")},
        data={"demo_mode": "true"},
    )
    assert corrupt.status_code == 422

    unsupported = test_client.post(
        "/api/quote/parse",
        files={"file": ("animated.gif", _image_bytes("GIF"), "image/gif")},
        data={"demo_mode": "true"},
    )
    assert unsupported.status_code == 415

    monkeypatch.setattr(main, "MAX_UPLOAD_BYTES", 32)
    oversized = test_client.post(
        "/api/quote/parse",
        files={"file": ("large.png", _image_bytes(), "image/png")},
        data={"demo_mode": "true"},
    )
    assert oversized.status_code == 413


def test_upload_rejects_images_over_pixel_limit(
    test_client: TestClient, monkeypatch: pytest.MonkeyPatch
):
    monkeypatch.setattr(main, "MAX_IMAGE_PIXELS", 3)
    response = test_client.post(
        "/api/quote/parse",
        files={"file": ("large.png", _image_bytes(size=(2, 2)), "image/png")},
        data={"demo_mode": "true"},
    )
    assert response.status_code == 413


def test_ocr_failure_falls_back_without_exposing_provider_error(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture,
):
    async def fail_call(*args, **kwargs):
        raise TimeoutError("private provider response")

    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(ocr, "_call_openai_vision", fail_call)
    result = asyncio.run(
        ocr.parse_quote_image(
            image_bytes=_image_bytes(), mime_type="image/png", demo_mode=False
        )
    )
    assert result.mode == "fallback"
    assert result.needs_manual_entry is True
    assert "private provider response" not in (result.warning or "")
    assert "private provider response" not in caplog.text


def test_ocr_invalid_structured_output_falls_back(monkeypatch: pytest.MonkeyPatch):
    async def invalid_call(*args, **kwargs):
        return {"items": [{"name": "   ", "quantity": 1, "amount": 50}]}

    monkeypatch.setenv("OPENAI_API_KEY", "test-key")
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(ocr, "_call_openai_vision", invalid_call)
    result = asyncio.run(
        ocr.parse_quote_image(
            image_bytes=_image_bytes(), mime_type="image/png", demo_mode=False
        )
    )
    assert result.mode == "fallback"
    assert result.needs_manual_entry is True


def test_saved_history_uses_snapshot_after_reference_prices_change(test_client: TestClient):
    response = test_client.post("/api/assess", json=_assessment_payload(save_record=True))
    assert response.status_code == 200
    original = response.json()
    record_id = original["record_id"]

    conn = database.get_connection()
    try:
        conn.execute(
            "UPDATE reference_prices SET low = 9000, high = 10000 WHERE category = ? AND item_alias LIKE ?",
            ("空调", "%上门费%"),
        )
        conn.commit()
    finally:
        conn.close()

    detail = test_client.get(f"/api/records/{record_id}")
    assert detail.status_code == 200
    assert detail.json() == original


def test_legacy_history_without_snapshot_uses_compatibility_path(test_client: TestClient):
    response = test_client.post("/api/assess", json=_assessment_payload(save_record=True))
    assert response.status_code == 200
    record_id = response.json()["record_id"]
    conn = database.get_connection()
    try:
        conn.execute(
            "UPDATE assessments SET assessment_snapshot_json = NULL WHERE id = ?",
            (record_id,),
        )
        conn.commit()
    finally:
        conn.close()

    detail = test_client.get(f"/api/records/{record_id}")
    assert detail.status_code == 200
    assert detail.json()["record_id"] == record_id
    assert detail.json()["decision"]["total_quote_amount"] == 100


def test_init_db_migrates_existing_assessments_table(tmp_path: Path):
    db_path = tmp_path / "legacy.db"
    conn = sqlite3.connect(db_path)
    conn.execute(
        """CREATE TABLE assessments (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id INTEGER NOT NULL,
            quote_id INTEGER NOT NULL,
            suggestion TEXT NOT NULL,
            repair_to_residual_ratio REAL NOT NULL,
            rule_id TEXT NOT NULL,
            reason TEXT NOT NULL,
            estimated_overpay REAL NOT NULL DEFAULT 0,
            age_years REAL NOT NULL DEFAULT 0,
            residual_value REAL NOT NULL DEFAULT 0,
            remaining_years REAL NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL
        )"""
    )
    conn.commit()
    conn.close()

    database.init_db(db_path)
    database.init_db(db_path)
    conn = database.get_connection(db_path)
    try:
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(assessments)")}
        assert "assessment_snapshot_json" in columns
        assert conn.execute("PRAGMA user_version").fetchone()[0] == 1
        seeded_count = conn.execute("SELECT COUNT(*) FROM reference_prices").fetchone()[0]
        assert seeded_count > 0
    finally:
        conn.close()
