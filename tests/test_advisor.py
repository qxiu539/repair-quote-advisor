"""Automated acceptance tests for all six specification modules."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import config, database
from backend.engine import calculate_depreciation, evaluate_decision, run_assessment
from backend.main import app
from backend.ocr import _extract_json_payload
from backend.schemas import ItemInput, QuoteLineItemInput


@pytest.fixture()
def test_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    test_db = tmp_path / "test_repair.db"
    monkeypatch.setattr(database, "DB_PATH", test_db)
    monkeypatch.setattr(config, "DB_PATH", test_db)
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
