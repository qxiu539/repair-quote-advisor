"""Deterministic pricing matcher, depreciation calculator, rule engine, and script builder.

All business decisions are computed strictly via fixed formulas and the local
reference price table — reproducible, auditable, and free of LLM hallucination.
"""

from __future__ import annotations

import re
from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from .config import (
    CATEGORY_ACCEPTANCE_CHECKLIST,
    CATEGORY_DEFAULT_LIFE_YEARS,
    CATEGORY_REPLACE_REFERENCE,
)
from .schemas import (
    AssessmentResponse,
    DecisionResult,
    DepreciationResult,
    EvaluatedQuoteItem,
    ItemInput,
    QuoteLineItemInput,
    ReferenceRangeInfo,
    ReplaceReference,
)

SUGGESTION_LABELS: dict[str, str] = {
    "pending": "信息不足，暂不判断",
    "repair": "建议修",
    "negotiate": "先砍价再修",
    "replace": "建议换新",
}


def _d(value: float | str | Decimal) -> Decimal:
    return Decimal(str(value))


def _round_money(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def _round_1dp(value: Decimal) -> Decimal:
    return value.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)


def _fmt_rmb(value: float | Decimal) -> str:
    d = _round_money(_d(value))
    if d == d.to_integral_value():
        return f"{int(d)}"
    return f"{d:.2f}".rstrip("0").rstrip(".")


def _normalize_text(text: str) -> str:
    return "".join(text.strip().lower().split())


def match_reference_price(
    item_name: str,
    category: str,
    references: list[dict[str, Any]],
) -> tuple[dict[str, Any], str] | None:
    """Match a quote line item against reference prices for its category.

    Order strictly per spec:
    1. Exact alias match
    2. Unambiguous alias after stripping known modifiers
    3. Unmatched -> None (never fabricate a price range)
    """
    name_norm = _normalize_text(item_name)
    if not name_norm:
        return None

    cat_refs = [r for r in references if r["category"] == category]

    # Exact alias match
    for ref in cat_refs:
        aliases = [a.strip() for a in str(ref["item_alias"]).split(",") if a.strip()]
        for alias in aliases:
            if _normalize_text(alias) == name_norm:
                return ref, alias

    # Strip short non-bundle parenthetical notes (e.g. 加氟（R32）, 高空作业费（6楼）)
    no_note = re.sub(r"[（(](?!.*[+＋、含包])[^（）()]{1,20}[）)]", "", name_norm)
    if no_note and no_note != name_norm:
        for ref in cat_refs:
            aliases = [a.strip() for a in str(ref["item_alias"]).split(",") if a.strip()]
            for alias in aliases:
                if _normalize_text(alias) == no_note:
                    return ref, alias

    # Only remove known modifiers. A second service or ambiguous alias stays unpriced.
    simple = re.sub(
        r"^(家用|普通|原厂|更换|维修|安装|本次|空调|冰箱|洗衣机|热水器|油烟机)+",
        "",
        no_note or name_norm,
    )
    simple = re.sub(r"(服务费|材料费|费用|费|服务)$", "", simple)
    hits = [
        (r, a)
        for r in cat_refs
        for a in r["item_alias"].split(",")
        if _normalize_text(a) == simple and len(simple) >= 2
    ]
    return hits[0] if len(hits) == 1 else None


def evaluate_quote_items(
    quote_items: list[QuoteLineItemInput],
    category: str,
    references: list[dict[str, Any]],
) -> tuple[list[EvaluatedQuoteItem], Decimal, Decimal]:
    """Match each quote line item, flag suspicious items, and compute totals."""
    evaluated: list[EvaluatedQuoteItem] = []
    total_amount = Decimal(0)
    estimated_overpay = Decimal(0)

    for qi in quote_items:
        qty = _d(qi.quantity)
        amount = None if qi.amount is None else _round_money(_d(qi.amount))
        price = None if qi.unit_price is None else _round_money(_d(qi.unit_price))
        mismatch = (
            amount is not None
            and price is not None
            and abs(amount - _round_money(price * qty)) > Decimal("0.01")
        )
        review = (
            amount is None or mismatch or (qi.confidence < 0.7 and not qi.confirmed)
        )
        discount = bool(re.search("优惠|减免|折扣|抵扣|立减|满减", qi.name))
        if amount is not None:
            if discount:
                amount = -abs(amount)
            total_amount += amount
        match = match_reference_price(qi.name, category, references)
        if match and qi.unit and qi.unit != match[0].get("unit", "次"):
            if "米" in (qi.unit, match[0].get("unit")) or qi.unit not in (
                "件",
                "个",
                "次",
                "台",
                "套",
            ):
                match = None
        if match and "铜管" in qi.name and not qi.unit:
            match = None
        if review or discount or not match:
            reason = (
                "请补录金额"
                if amount is None
                else "单价乘以数量与金额不符"
                if mismatch
                else "识别置信度低，请确认"
                if review
                else "优惠仅计入实付总额"
                if discount
                else "待核实，请确认计价单位、服务范围或拆分套餐。"
            )
            evaluated.append(
                EvaluatedQuoteItem(
                    **{**qi.model_dump(), "amount": amount},
                    matched=False,
                    verdict="discount" if discount and not review else "unknown",
                    overpay=0,
                    reason=reason,
                    needs_review=review,
                    amount_mismatch=mismatch,
                )
            )
            continue
        needs_review = amount_mismatch = False

        ref, matched_alias = match
        unit_low = _d(ref["low"])
        unit_high = _d(ref["high"])
        range_low = _round_money(unit_low * qty)
        range_high = _round_money(unit_high * qty)

        if amount > range_high:
            overpay = _round_money(amount - range_high)
            verdict = "suspicious"
            reason = (
                f"报价 ¥{_fmt_rmb(amount)} 高于参考区间上限 ¥{_fmt_rmb(range_high)}，"
                f"超出 ¥{_fmt_rmb(overpay)}。"
            )
            estimated_overpay += overpay
        else:
            overpay = Decimal(0)
            verdict = "normal"
            if amount == 0:
                reason = "已填免费，请确认没有附加条件。"
            elif amount < range_low:
                reason = (
                    f"报价 ¥{_fmt_rmb(amount)} 低于常见区间下限 ¥{_fmt_rmb(range_low)}，"
                    f"请注意确认配件品质与是否另有隐性收费。"
                )
            else:
                reason = f"报价在参考区间 ¥{_fmt_rmb(range_low)}–¥{_fmt_rmb(range_high)} 内。"

        evaluated.append(
            EvaluatedQuoteItem(
                name=qi.name.strip(),
                description=qi.description.strip(),
                quantity=float(qty),
                unit_price=qi.unit_price,
                unit=qi.unit,
                confirmed=qi.confirmed,
                amount=float(amount),
                confidence=qi.confidence,
                matched=True,
                verdict=verdict,
                ref_range=ReferenceRangeInfo(
                    low=float(range_low),
                    high=float(range_high),
                    unit_low=float(unit_low),
                    unit_high=float(unit_high),
                    matched_alias=matched_alias,
                    basis=str(ref["basis"]),
                    updated_at=str(ref["updated_at"]),
                ),
                overpay=float(overpay),
                reason=reason,
                needs_review=needs_review,
                amount_mismatch=amount_mismatch,
            )
        )

    return evaluated, _round_money(total_amount), _round_money(estimated_overpay)


def calculate_depreciation(
    item: ItemInput,
    ref_date: date | None = None,
) -> DepreciationResult:
    """Compute straight-line depreciation strictly per specification."""
    today = ref_date or date.today()
    expected_life = _d(
        item.expected_life_years
        if item.expected_life_years is not None
        else CATEGORY_DEFAULT_LIFE_YEARS[item.category]
    )
    purchase_price = _d(item.purchase_price)

    days_used = max(0, (today - item.purchase_date).days)
    age_years = _round_1dp(_d(days_used) / Decimal("365.25"))

    ratio_remaining = Decimal(1) - (age_years / expected_life)
    residual_factor = max(Decimal("0.1"), ratio_remaining)
    residual_value = _round_money(purchase_price * residual_factor)
    remaining_years = max(Decimal("0.0"), _round_1dp(expected_life - age_years))

    return DepreciationResult(
        age_years=float(age_years),
        residual_value=float(residual_value),
        remaining_years=float(remaining_years),
        expected_life_years=float(expected_life),
        purchase_price=float(purchase_price),
        formula_note=(
            "残值为直线折旧估算值：购买价 × max(0.1, 1 - 使用年数 ÷ 预期寿命)，仅供参考，不代表二手回收实价。"
        ),
    )


def evaluate_decision(
    *,
    total_amount: Decimal | float,
    estimated_overpay: Decimal | float,
    depreciation: DepreciationResult,
    category: str,
) -> DecisionResult:
    """Apply the four fixed decision rules in strict priority order."""
    total_amount = _round_money(_d(total_amount))
    estimated_overpay = _round_money(_d(estimated_overpay))
    residual = _d(depreciation.residual_value)
    remaining = _d(depreciation.remaining_years)
    expected_life = _d(depreciation.expected_life_years)

    if residual > 0:
        ratio = (total_amount / residual).quantize(
            Decimal("0.0001"), rounding=ROUND_HALF_UP
        )
        percent = int(
            (total_amount * Decimal(100) / residual).quantize(
                Decimal(1), rounding=ROUND_HALF_UP
            )
        )
    else:
        ratio = Decimal("9.9999")
        percent = 999

    target_negotiate_price = min(total_amount, _round_money(residual * Decimal("0.30")))

    # Exact rational boundary comparisons (avoid float jitter at 30% / 60% / 2.0 yrs)
    lhs_100 = total_amount * Decimal(100)
    rhs_60 = residual * Decimal(60)
    rhs_30 = residual * Decimal(30)

    if lhs_100 >= rhs_60:
        suggestion = "replace"
        rule_id = "R1"
        reason = (
            f"本次维修报价 ¥{_fmt_rmb(total_amount)} 已达到估算残值 ¥{_fmt_rmb(residual)} 的 {percent}%（≥ 60%），"
            f"继续投入维修性价比偏低，建议直接换新。"
        )
    elif remaining < Decimal("2.0") and lhs_100 > rhs_30:
        suggestion = "replace"
        rule_id = "R2"
        reason = (
            f"设备剩余预期寿命仅 {remaining} 年（不足 2 年），且维修报价占估算残值 {percent}%（> 30%），"
            f"短期内再次故障风险较高，建议换新。"
        )
    elif lhs_100 <= rhs_30 and remaining >= Decimal("2.0"):
        suggestion = "repair"
        rule_id = "R3"
        if estimated_overpay > 0:
            reason = (
                f"维修总价仅占估算残值 {percent}%（≤ 30%）且剩余预期寿命 {remaining} 年（≥ 2 年），整体值得维修；"
                f"但存在单项偏高（折前超参考上限 ¥{_fmt_rmb(estimated_overpay)}），建议核实后再修。"
            )
        else:
            reason = (
                f"维修报价 ¥{_fmt_rmb(total_amount)} 仅占估算残值 ¥{_fmt_rmb(residual)} 的 {percent}%（≤ 30%），"
                f"且剩余预期寿命还有 {remaining} 年（≥ 2 年），维修划算。"
            )
    else:
        suggestion = "negotiate"
        rule_id = "R4"
        if remaining < Decimal("2.0"):
            reason = (
                f"设备剩余预期寿命仅 {remaining} 年（不足 2 年），虽然当前报价占残值 {percent}%（≤ 30%），"
                f"建议先与师傅确认低成本处理或把费用进一步压低后再修。"
            )
        else:
            reason = (
                f"维修报价占估算残值 {percent}%（介于 30%–60%），建议先砍价再修，"
                f"争取把总价压到残值 30%（约 ¥{_fmt_rmb(target_negotiate_price)}）以内。"
            )

    replace_ref = CATEGORY_REPLACE_REFERENCE.get(category)
    annual_low: float | None = None
    annual_high: float | None = None
    if replace_ref and expected_life > 0:
        annual_low = float(_round_money(_d(replace_ref["low"]) / expected_life))
        annual_high = float(_round_money(_d(replace_ref["high"]) / expected_life))

    return DecisionResult(
        suggestion=suggestion,
        suggestion_label=SUGGESTION_LABELS[suggestion],
        total_quote_amount=float(total_amount),
        repair_to_residual_ratio=float(ratio),
        repair_to_residual_percent=percent,
        rule_id=rule_id,
        reason=reason,
        estimated_overpay=float(estimated_overpay),
        target_negotiate_price=float(target_negotiate_price),
        annual_replace_cost_low=annual_low,
        annual_replace_cost_high=annual_high,
    )


def inspect_lines(lines, item, total):
    from .risk import inspect

    return inspect(lines, item, total, CATEGORY_REPLACE_REFERENCE[item.category]["low"])


def run_assessment(
    *,
    item: ItemInput,
    quote_items: list[QuoteLineItemInput],
    references: list[dict[str, Any]],
    raw_image_path: str = "",
    declared_total_amount: float | None = None,
    ref_date: date | None = None,
    record_id: int | None = None,
    created_at: str | None = None,
) -> AssessmentResponse:
    """Run full deterministic assessment pipeline."""
    summaries = [
        q
        for q in quote_items
        if re.fullmatch(
            r"(?:合计|小计|总计|总金额|合计金额|应付金额|总价)[:：]?", q.name
        )
    ]
    quote_items = [q for q in quote_items if q not in summaries]
    if declared_total_amount is None and summaries:
        declared_total_amount = summaries[-1].amount
    evaluated_items, line_items_total_amount, estimated_overpay = evaluate_quote_items(
        quote_items=quote_items,
        category=item.category,
        references=references,
    )
    if declared_total_amount is None:
        total_amount = line_items_total_amount
        total_difference = Decimal("0.00")
        totals_match = True
    else:
        total_amount = _round_money(_d(declared_total_amount))
        total_difference = _round_money(total_amount - line_items_total_amount)
        totals_match = abs(total_difference) <= Decimal("0.01")

    warnings: list[str] = []
    if not totals_match and all(q.amount is not None for q in evaluated_items):
        warnings.append(
            f"单据总额 ¥{_fmt_rmb(total_amount)} 与分项合计 ¥{_fmt_rmb(line_items_total_amount)} "
            f"相差 ¥{_fmt_rmb(abs(total_difference))}，请人工核对。"
        )
    if any(qi.amount_mismatch for qi in evaluated_items):
        warnings.append("至少一个分项的单价乘以数量与分项金额不一致，请人工核对。")
    missing = any(q.amount is None for q in evaluated_items) or not evaluated_items
    if missing:
        warnings.append("请补齐项目及金额，免费项目请明确填 0。")
        totals_match = False
    if any(q.confidence < 0.7 and not q.confirmed for q in evaluated_items):
        warnings.append("请逐项确认低置信度内容。")
    if any(
        q.amount is None or abs(_d(q.amount) - total_amount) > Decimal(".01")
        for q in summaries
    ):
        warnings.append("合计行不一致，请移除小计并填写整单金额。")
    if any(
        q.amount is not None and q.amount < 0 and q.verdict != "discount"
        for q in evaluated_items
    ):
        warnings.append("请核实优惠金额。")
    if line_items_total_amount < 0 or not any(
        q.verdict != "discount" for q in evaluated_items
    ):
        warnings.append("请检查收费和减免明细。")
    if any(q.verdict == "discount" for q in evaluated_items):
        warnings_note = "差额按折前单项计算，优惠仅抵扣整单。"
    else:
        warnings_note = ""
    coverage, risks = inspect_lines(evaluated_items, item, total_amount)
    dep_ok = (
        item.purchase_date
        and item.purchase_date <= (ref_date or date.today())
        and item.purchase_price
    )
    depreciation = (
        calculate_depreciation(item=item, ref_date=ref_date) if dep_ok else None
    )
    if not depreciation:
        warnings.append("补充购买日期和原价后才能估算残值。")
    elif depreciation.residual_value <= 0:
        warnings.append("请核实购买价格。")
    if warnings:
        decision = DecisionResult(
            suggestion="pending",
            suggestion_label="信息不足，暂不判断",
            total_quote_amount=None
            if missing and declared_total_amount is None
            else float(total_amount),
            rule_id="WAIT",
            reason=" ".join(warnings),
            repair_to_residual_ratio=0,
            repair_to_residual_percent=0,
            estimated_overpay=float(estimated_overpay),
            target_negotiate_price=0,
        )
    else:
        decision = evaluate_decision(
            total_amount=total_amount,
            estimated_overpay=estimated_overpay,
            depreciation=depreciation,
            category=item.category,
        )
    abnormal_scripts = list(dict.fromkeys(r["ask"] for r in risks))
    negotiate_questions = abnormal_scripts.copy()
    if (
        decision.suggestion == "negotiate"
        and decision.target_negotiate_price < total_amount
    ):
        negotiate_questions.append(
            f"师傅，预算约 ¥{_fmt_rmb(decision.target_negotiate_price)}，能否只处理必要项目？"
        )
    if decision.suggestion == "replace":
        negotiate_questions.append("如果暂时不修，只付检测费需要多少钱？")
    negotiate_questions += [
        "能把材料和工时分开写清楚吗？",
        "确认总价后，还会有其他收费吗？",
        "配件和人工分别保修多久？",
    ]
    checklist = CATEGORY_ACCEPTANCE_CHECKLIST[item.category]
    money = (
        "待补齐"
        if decision.total_quote_amount is None
        else "¥" + _fmt_rmb(decision.total_quote_amount)
    )
    family_summary = (
        f"修查查 · {item.category} ｜ {decision.suggestion_label}\n报价 {money}"
    )
    if depreciation:
        family_summary += f" · 估算残值 ¥{_fmt_rmb(depreciation.residual_value)}"
    family_summary += f"\n已核价 {coverage['matched']}/{coverage['count']} 项。"
    if coverage["matched"]:
        family_summary += f"折前超出参考上限 ¥{_fmt_rmb(estimated_overpay)}。"
    if coverage["count"] > coverage["matched"]:
        family_summary += "其余项目待核实。"
    if warnings:
        family_summary += " ".join(warnings)
    family_summary += "\n" + warnings_note + "本地演示参考，非实际节省金额。"
    replace_ref_raw = CATEGORY_REPLACE_REFERENCE.get(item.category)
    replace_ref = (
        ReplaceReference(
            low=float(replace_ref_raw["low"]),
            high=float(replace_ref_raw["high"]),
            note=str(replace_ref_raw["note"]),
        )
        if replace_ref_raw
        else None
    )

    expected_life = (
        item.expected_life_years
        if item.expected_life_years is not None
        else CATEGORY_DEFAULT_LIFE_YEARS[item.category]
    )

    return AssessmentResponse(
        record_id=record_id,
        created_at=created_at,
        raw_image_path=raw_image_path,
        item={
            "name": item.name,
            "category": item.category,
            "purchase_date": item.purchase_date.isoformat()
            if item.purchase_date
            else None,
            "brand_model": item.brand_model,
            "warranty": item.warranty,
            "purchase_price": item.purchase_price,
            "expected_life_years": expected_life,
            "repair_count": item.repair_count,
        },
        quote_items=evaluated_items,
        depreciation=depreciation,
        decision=decision,
        abnormal_item_scripts=abnormal_scripts,
        negotiate_questions=negotiate_questions,
        acceptance_checklist=checklist,
        family_summary=family_summary,
        replace_reference=replace_ref,
        declared_total_amount=(
            float(_round_money(_d(declared_total_amount)))
            if declared_total_amount is not None
            else None
        ),
        coverage=coverage,
        risks=risks,
        line_items_total_amount=None if missing else float(line_items_total_amount),
        total_amount_difference=None if missing else float(total_difference),
        totals_match=totals_match,
        needs_manual_review=bool(warnings),
        warnings=warnings,
    )
