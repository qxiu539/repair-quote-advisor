"""Deterministic pricing matcher, depreciation calculator, rule engine, and script builder.

All business decisions are computed strictly via fixed formulas and the local
reference price table — reproducible, auditable, and free of LLM hallucination.
"""

from __future__ import annotations

from datetime import date
from decimal import Decimal, ROUND_HALF_UP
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
    "repair": "建议修",
    "negotiate": "先砍价再修",
    "replace": "建议换新",
}


def _d(value: float | int | str | Decimal) -> Decimal:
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
    2. Contains match (preferring the longest matching alias)
    3. Unmatched -> None (never fabricate a price range)
    """
    name_norm = _normalize_text(item_name)
    if not name_norm:
        return None

    cat_refs = [r for r in references if r["category"] == category]

    # Pass 1: exact alias match
    for ref in cat_refs:
        aliases = [a.strip() for a in str(ref["item_alias"]).split(",") if a.strip()]
        for alias in aliases:
            if _normalize_text(alias) == name_norm:
                return ref, alias

    # Pass 2: contains match (prefer longest alias, then alias-in-name over name-in-alias)
    candidates: list[tuple[int, int, int, dict[str, Any], str]] = []
    for ref in cat_refs:
        aliases = [a.strip() for a in str(ref["item_alias"]).split(",") if a.strip()]
        for alias in aliases:
            alias_norm = _normalize_text(alias)
            if not alias_norm:
                continue
            if alias_norm in name_norm:
                candidates.append((len(alias_norm), 1, -int(ref.get("id", 0)), ref, alias))
            elif len(name_norm) >= 2 and name_norm in alias_norm:
                candidates.append((len(name_norm), 0, -int(ref.get("id", 0)), ref, alias))

    if candidates:
        candidates.sort(key=lambda c: (c[0], c[1], c[2]), reverse=True)
        _, _, _, best_ref, best_alias = candidates[0]
        return best_ref, best_alias

    return None


def evaluate_quote_items(
    quote_items: list[QuoteLineItemInput],
    category: str,
    references: list[dict[str, Any]],
) -> tuple[list[EvaluatedQuoteItem], Decimal, Decimal]:
    """Match each quote line item, flag suspicious items, and compute totals."""
    evaluated: list[EvaluatedQuoteItem] = []
    total_amount = Decimal("0")
    estimated_overpay = Decimal("0")

    for qi in quote_items:
        qty = _d(qi.quantity)
        needs_review = qi.confidence < 0.7 or qi.amount is None
        amount_mismatch = False

        if qi.amount is not None:
            amount = _round_money(_d(qi.amount))
            if qi.unit_price is not None:
                unit_price = _round_money(_d(qi.unit_price))
            else:
                unit_price = _round_money(amount / qty) if qty > 0 else amount
        elif qi.unit_price is not None:
            unit_price = _round_money(_d(qi.unit_price))
            amount = _round_money(unit_price * qty)
        else:
            unit_price = Decimal("0")
            amount = Decimal("0")

        if qi.amount is not None and qi.unit_price is not None:
            calculated_amount = _round_money(_d(qi.unit_price) * qty)
            amount_mismatch = abs(amount - calculated_amount) > Decimal("0.01")
            needs_review = needs_review or amount_mismatch

        total_amount += amount

        match = match_reference_price(qi.name, category, references)
        if match is None:
            evaluated.append(
                EvaluatedQuoteItem(
                    name=qi.name.strip(),
                    description=qi.description.strip(),
                    quantity=float(qty),
                    unit_price=float(unit_price),
                    amount=float(amount),
                    confidence=qi.confidence,
                    matched=False,
                    verdict="unknown",
                    ref_range=None,
                    overpay=0.0,
                    reason=(
                        "未命中本地参考价格表，标记为待核实，不编造参考区间。"
                        + (" 单价乘以数量与分项金额不一致，请人工核对。" if amount_mismatch else "")
                    ),
                    needs_review=needs_review,
                    amount_mismatch=amount_mismatch,
                )
            )
            continue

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
            overpay = Decimal("0")
            verdict = "normal"
            if amount < range_low and amount > 0:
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
                unit_price=float(unit_price),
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

    ratio_remaining = Decimal("1") - (age_years / expected_life)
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
    total_amount: Decimal | float | int,
    estimated_overpay: Decimal | float | int,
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
            (total_amount * Decimal("100") / residual).quantize(
                Decimal("1"), rounding=ROUND_HALF_UP
            )
        )
    else:
        ratio = Decimal("9.9999")
        percent = 999

    target_negotiate_price = _round_money(residual * Decimal("0.30"))

    # Exact rational boundary comparisons (avoid float jitter at 30% / 60% / 2.0 yrs)
    lhs_100 = total_amount * Decimal("100")
    rhs_60 = residual * Decimal("60")
    rhs_30 = residual * Decimal("30")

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
                f"但存在单项偏高（预估多花 ¥{_fmt_rmb(estimated_overpay)}），建议核实后再修。"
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


def build_scripts_and_checklist(
    *,
    quote_items: list[EvaluatedQuoteItem],
    decision: DecisionResult,
    depreciation: DepreciationResult,
    category: str,
    item_name: str,
) -> tuple[list[str], list[str], list[str], str]:
    """Template-assemble spoken negotiation scripts, checklist, and WeChat family summary."""
    abnormal_scripts: list[str] = []

    for qi in quote_items:
        if qi.verdict == "suspicious" and qi.ref_range is not None:
            qty_note = f"（{qi.quantity:g} 份）" if qi.quantity != 1 else ""
            abnormal_scripts.append(
                f"师傅，「{qi.name}」{qty_note}您报 ¥{_fmt_rmb(qi.amount)}，我打听了下平时一般就 "
                f"¥{_fmt_rmb(qi.ref_range.low)}–¥{_fmt_rmb(qi.ref_range.high)}（多出来约 ¥{_fmt_rmb(qi.overpay)}）。"
                f"您跟我说说贵在啥配件还是工时上？能不能按正常行情算？"
            )
        elif qi.verdict == "unknown":
            abnormal_scripts.append(
                f"师傅，「{qi.name}」这项报 ¥{_fmt_rmb(qi.amount)}，我手头没查到常见参考价（待核实），"
                f"您帮忙写清楚具体换什么型号的配件，这项必须现在一起做吗？"
            )

    conclusion_questions: list[str] = []
    if decision.suggestion == "replace":
        conclusion_questions = [
            f"师傅，我算了下这台{category}现在大概也就值 ¥{_fmt_rmb(depreciation.residual_value)}，"
            f"修一下要 ¥{_fmt_rmb(decision.total_quote_amount)} 实在不太划算。要是这次先不修，只结上门检测费是多少钱？",
            "这台机器用了不少年了，修完核心部件还能保用多久？万一过俩月又出同样毛病怎么算？",
            "单子上这几项里，哪些是必须修的、哪些可以不做？麻烦把配件费和手工费分开写一下。",
        ]
    elif decision.suggestion == "negotiate":
        conclusion_questions = [
            f"师傅，这台{category}我预算想压在 ¥{_fmt_rmb(decision.target_negotiate_price)} 以内（残值的三成），"
            f"要是只处理最关键的毛病，总价能不能按这个数商量一下？",
            "您要换的配件是原厂的还是副厂通用的？差价大概多少、分别保修几个月？",
            "咱们谈好这个价之后，修的过程里不会再临时加打压费、耗材费这些了吧？",
        ]
    else:
        conclusion_questions = [
            f"师傅，那咱们就修，先说好 ¥{_fmt_rmb(decision.total_quote_amount)} 就是全包一口价，修好前不会再加收别的费用吧？",
            "换完的配件和人工分别保修多久？麻烦您开个写明项目、金额和保修期的收据或电子凭证。",
            "换下来的旧件麻烦留给我看一眼，修好后咱们当场开机试一遍，确认没问题再结账。",
        ]

    negotiate_questions = abnormal_scripts + conclusion_questions
    checklist = list(CATEGORY_ACCEPTANCE_CHECKLIST.get(category, []))

    # Build plain-Chinese WeChat summary for forwarding to parents / family
    summary_lines = [
        f"【家电维修核价：{decision.suggestion_label}】",
        f"设备：{item_name}（约用了 {depreciation.age_years:g} 年，估算残值约 ¥{_fmt_rmb(depreciation.residual_value)}）",
        f"师傅总报价：¥{_fmt_rmb(decision.total_quote_amount)}（占残值 {decision.repair_to_residual_percent}%）",
    ]
    suspicious_items = [
        qi for qi in quote_items if qi.verdict == "suspicious" and qi.ref_range is not None
    ]
    if suspicious_items:
        summary_lines.append(
            f"\n这几项报贵了（按高值算多报约 ¥{_fmt_rmb(decision.estimated_overpay)}）："
        )
        for qi in suspicious_items:
            summary_lines.append(
                f"· {qi.name}：报 ¥{_fmt_rmb(qi.amount)}（常见 ¥{_fmt_rmb(qi.ref_range.low)}–¥{_fmt_rmb(qi.ref_range.high)}，偏高 ¥{_fmt_rmb(qi.overpay)}）"
            )
    else:
        summary_lines.append("\n各项报价未发现明显高于常见区间。")

    summary_lines.append("\n可以直接照着问师傅：")
    for idx, q in enumerate(negotiate_questions[:3], start=1):
        summary_lines.append(f"{idx}. {q}")

    family_summary = "\n".join(summary_lines)
    return abnormal_scripts, negotiate_questions, checklist, family_summary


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
    if not totals_match:
        warnings.append(
            f"单据总额 ¥{_fmt_rmb(total_amount)} 与分项合计 ¥{_fmt_rmb(line_items_total_amount)} "
            f"相差 ¥{_fmt_rmb(abs(total_difference))}，请人工核对。"
        )
    if any(qi.amount_mismatch for qi in evaluated_items):
        warnings.append("至少一个分项的单价乘以数量与分项金额不一致，请人工核对。")
    depreciation = calculate_depreciation(item=item, ref_date=ref_date)
    decision = evaluate_decision(
        total_amount=total_amount,
        estimated_overpay=estimated_overpay,
        depreciation=depreciation,
        category=item.category,
    )
    abnormal_scripts, negotiate_questions, checklist, family_summary = build_scripts_and_checklist(
        quote_items=evaluated_items,
        decision=decision,
        depreciation=depreciation,
        category=item.category,
        item_name=item.name,
    )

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
            "purchase_date": item.purchase_date.isoformat(),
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
        line_items_total_amount=float(line_items_total_amount),
        total_amount_difference=float(total_difference),
        totals_match=totals_match,
        needs_manual_review=(not totals_match or any(qi.needs_review for qi in evaluated_items)),
        warnings=warnings,
    )
