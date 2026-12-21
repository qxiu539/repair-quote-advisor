"""Pydantic request and response schemas matching the specification."""

from __future__ import annotations

import re
from datetime import date
from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class QuoteLineItemInput(BaseModel):
    unit: str = Field("", max_length=8)
    confirmed: bool = False

    @model_validator(mode="after")
    def valid_credit(self):
        if (
            self.amount is not None
            and self.amount < 0
            and not re.search("优惠|减免|折扣|抵扣|立减|满减", self.name)
        ):
            raise ValueError("负金额请单独列为优惠或减免")
        return self

    name: str = Field(..., min_length=1, max_length=100, description="项目名称")
    description: str = Field(default="", description="补充描述")
    quantity: float = Field(
        default=1.0, ge=0.001, le=1e8, allow_inf_nan=False, description="数量"
    )
    unit_price: float | None = Field(
        default=None, ge=0, le=1e8, allow_inf_nan=False, description="单价"
    )
    amount: float | None = Field(
        default=None, ge=-1e8, le=1e8, allow_inf_nan=False, description="金额"
    )
    confidence: float = Field(
        default=1.0, ge=0.0, le=1.0, allow_inf_nan=False, description="识别置信度 0-1"
    )

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("报价项目名称不能为空")
        return value


class ParsedQuoteResponse(BaseModel):
    mode: Literal["demo", "ai", "fallback"]
    raw_image_path: str = ""
    total_amount: float | None = None
    items: list[QuoteLineItemInput] = Field(default_factory=list)
    needs_manual_entry: bool = False
    warning: str | None = None
    suggested_preset_id: str | None = None
    suggested_item: dict[str, object] | None = None


class ItemInput(BaseModel):
    name: str = Field(default="家用电器", min_length=1, description="物品名称")
    category: Literal["空调", "洗衣机", "热水器", "冰箱", "油烟机"] = Field(
        ..., description="品类"
    )
    warranty: str = ""
    brand_model: str = ""
    purchase_date: date | None = Field(None, description="购买日期")
    purchase_price: float | None = Field(
        None, gt=0, le=1e8, allow_inf_nan=False, description="购买价"
    )
    expected_life_years: float | None = Field(
        default=None,
        gt=0,
        le=30,
        allow_inf_nan=False,
        description="预期寿命年数，不填则取品类默认值",
    )
    repair_count: int = Field(default=0, ge=0, description="历史维修次数")

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("物品名称不能为空")
        return value


class AssessRequest(BaseModel):
    item: ItemInput
    demo: bool = False
    quote_items: list[QuoteLineItemInput] = Field(..., min_length=1, max_length=100)
    raw_image_path: str = Field(
        "", pattern=r"^(?:/(?:uploads|samples)/[a-zA-Z0-9_-]+\.(?:jpeg|jpg|png|webp))?$"
    )
    total_amount: float | None = Field(default=None, ge=0, le=1e8, allow_inf_nan=False)
    save_record: bool = Field(default=True, description="是否保存到历史记录")
    record_id: int | None = Field(
        default=None, description="若传入已有评估记录 ID，则原地更新该记录"
    )


class ReferenceRangeInfo(BaseModel):
    low: float
    high: float
    unit_low: float
    unit_high: float
    matched_alias: str
    basis: str
    updated_at: str


class EvaluatedQuoteItem(BaseModel):
    name: str
    description: str
    quantity: float
    unit: str = ""
    confirmed: bool = False
    unit_price: float | None
    amount: float | None
    confidence: float
    matched: bool
    verdict: Literal["normal", "suspicious", "unknown", "discount"]
    ref_range: ReferenceRangeInfo | None = None
    overpay: float
    reason: str
    needs_review: bool = False
    amount_mismatch: bool = False


class DepreciationResult(BaseModel):
    age_years: float
    residual_value: float
    remaining_years: float
    expected_life_years: float
    purchase_price: float
    formula_note: str


class DecisionResult(BaseModel):
    suggestion: Literal["repair", "negotiate", "replace", "pending"]
    suggestion_label: str
    total_quote_amount: float | None
    repair_to_residual_ratio: float
    repair_to_residual_percent: int
    rule_id: Literal["R1", "R2", "R3", "R4", "WAIT"]
    reason: str
    estimated_overpay: float
    target_negotiate_price: float
    annual_replace_cost_low: float | None = None
    annual_replace_cost_high: float | None = None


class ReplaceReference(BaseModel):
    low: float
    high: float
    note: str


class AssessmentResponse(BaseModel):
    record_id: int | None = None
    created_at: str | None = None
    raw_image_path: str = ""
    item: dict[str, object]
    quote_items: list[EvaluatedQuoteItem]
    version: str = "2.0"
    price_version: str = "ee4f925-demo"
    coverage: dict = Field(default_factory=dict)
    risks: list[dict] = Field(default_factory=list)
    legacy: bool = False
    depreciation: DepreciationResult | None
    decision: DecisionResult
    abnormal_item_scripts: list[str]
    negotiate_questions: list[str]
    acceptance_checklist: list[str]
    family_summary: str = ""
    replace_reference: ReplaceReference | None = None
    declared_total_amount: float | None = None
    line_items_total_amount: float | None = 0.0
    total_amount_difference: float | None = 0.0
    totals_match: bool = True
    needs_manual_review: bool = False
    warnings: list[str] = Field(default_factory=list)


class ReferencePriceItem(BaseModel):
    unit: str = "次"
    region: str = "未细分"
    source_url: str | None = None
    scope: str = "未明确"
    status: str = "演示参考 · 未独立核实"
    version: str = "ee4f925-demo"
    id: int
    category: str
    item_alias: str
    low: float
    high: float
    basis: str
    updated_at: str


class RecordSummary(BaseModel):
    id: int
    created_at: str
    item_name: str
    category: str
    total_amount: float | None
    residual_value: float
    repair_to_residual_ratio: float
    repair_to_residual_percent: int
    suggestion: Literal["repair", "negotiate", "replace", "pending"]
    suggestion_label: str
    rule_id: str
    estimated_overpay: float
    reason: str
