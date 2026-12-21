"""Explicit prompts to verify a charge, never a diagnosis."""

import re
from decimal import Decimal as D


def inspect(lines, item, total, new_low):
    charges = [q for q in lines if q.verdict != "discount"]
    matched = [q for q in charges if q.matched]
    amount = lambda rows: sum((D(str(q.amount or 0)) for q in rows), D(0))
    full = all(q.amount is not None for q in charges)
    gross = amount(charges)
    coverage = dict(
        count=len(charges),
        matched=len(matched),
        items=round(100 * len(matched) / len(charges)) if charges else 0,
        money=round(100 * amount(matched) / gross) if gross and full else None,
        unknown=float(gross - amount(matched)) if full else None,
        upper=round(sum(q.ref_range.high for q in matched), 2),
    )
    risks = []

    def add(label, ask, group, level="check"):
        risks.append(
            dict(
                label=label,
                ask=ask,
                level=level,
                names=[q.name for q in group],
                amount=float(amount(group))
                if group and all(q.amount is not None for q in group)
                else None,
            )
        )

    seen = {}
    for q in charges:
        if q.needs_review:
            add(q.reason, "请把项目、单价和数量再写清楚好吗？", [q], "unknown")
            continue
        if q.verdict == "suspicious":
            lo, hi = q.ref_range.low, q.ref_range.high
            add(
                f"高于参考上限 ¥{q.overpay:g}",
                f"「{q.name}」报价 {q.amount:g} 元，我查到的演示参考是 {lo:g}～{hi:g} 元，具体包括什么服务？",
                [q],
                "high",
            )
        elif not q.matched:
            add(
                "待核实 · 没有同口径参考价",
                f"「{q.name}」待核实，能列明具体服务和计费单位吗？",
                [q],
                "unknown",
            )
        key = q.ref_range.matched_alias if q.matched else q.name.strip()
        if key in seen:
            add("同名收费重复出现", "这两笔分别对应哪一次服务？", [seen[key], q])
        seen[key] = q
        if re.search(r"套餐|[+＋、]|打包", q.name):
            add("组合收费待拆分", "套餐能分开写明各项费用和必要性吗？", [q])
        if re.search("另算|另收|起步|另计|待定", q.name + q.description):
            add("可能另有费用", "最终含税、含材料的总价是多少？", [q])
        if re.search("铜管|按米|按件", q.name) and not q.unit:
            add("计价单位缺失", "可以当面量一下，再写清单价和实际数量吗？", [q])
        if re.search(
            "电容|压缩机|配件|主板|电机|泵|阀|传感器", q.name
        ) and not re.search("[A-Za-z0-9]{3}", q.description):
            add("配件型号待确认", "能写明新件型号、原厂或通用件及保修期吗？", [q])
    for a, b, label in [
        ("上门", "检测", "上门与检测"),
        ("人工|工时", "安装", "人工与安装"),
        ("配件|材料", "人工|工时", "材料与人工"),
    ]:
        group = [q for q in charges if re.search(a + "|" + b, q.name)]
        if (
            len(group) > 1
            and any(re.search(a, q.name) for q in group)
            and any(re.search(b, q.name) for q in group)
        ):
            add(label + "收费可能重叠", label + "具体各含什么，能否抵扣？", group)
    if full and total >= D(str(new_low)) * D(".8"):
        add("已接近同类新机参考低价", "能先给我不维修的结算价吗？", charges)
    if item.warranty and item.warranty not in ("无", "已过保"):
        add("请核对保修范围", "本项在原保修或上次维修保修范围吗？", [])
    if item.repair_count >= 2:
        add("已有多次维修记录", "是否为同一原因返修，可以免收哪些费用？", [])
    return coverage, sorted(risks, key=lambda r: r["level"] != "high")
