"""Configuration, category defaults, checklists, and demo presets."""

from __future__ import annotations

import os
from datetime import date, timedelta
from pathlib import Path

from dotenv import load_dotenv

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")

BACKEND_DIR = PROJECT_ROOT / "backend"
FRONTEND_DIR = PROJECT_ROOT / "frontend"
SAMPLES_DIR = PROJECT_ROOT / "samples"
UPLOADS_DIR = BACKEND_DIR / "uploads"
DB_PATH = Path(os.getenv("REPAIR_DB_PATH", str(BACKEND_DIR / "repair_advisor.db")))


def _positive_int_env(name: str, default: int) -> int:
    try:
        value = int(os.getenv(name, str(default)))
    except (TypeError, ValueError):
        return default
    return value if value > 0 else default


MAX_UPLOAD_BYTES = _positive_int_env("MAX_UPLOAD_BYTES", 10 * 1024 * 1024)
MAX_IMAGE_PIXELS = _positive_int_env("MAX_IMAGE_PIXELS", 20_000_000)

CATEGORIES = ["空调", "洗衣机", "热水器", "冰箱", "油烟机"]

CATEGORY_DEFAULT_LIFE_YEARS: dict[str, float] = {
    "空调": 10.0,
    "洗衣机": 10.0,
    "热水器": 8.0,
    "冰箱": 12.0,
    "油烟机": 8.0,
}

CATEGORY_REPLACE_REFERENCE: dict[str, dict[str, object]] = {
    "空调": {
        "low": 2200,
        "high": 4500,
        "note": "主流 1.5 匹变频挂机常见新机售价区间（参考）",
    },
    "洗衣机": {
        "low": 1500,
        "high": 3500,
        "note": "主流 10kg 滚筒洗衣机常见新机售价区间（参考）",
    },
    "热水器": {
        "low": 1200,
        "high": 2800,
        "note": "主流电热水器 / 燃气热水器常见新机售价区间（参考）",
    },
    "冰箱": {
        "low": 2000,
        "high": 4800,
        "note": "主流双门 / 十字门风冷冰箱常见新机售价区间（参考）",
    },
    "油烟机": {
        "low": 1500,
        "high": 3500,
        "note": "主流顶吸 / 侧吸油烟机常见新机售价区间（参考）",
    },
}

CATEGORY_ACCEPTANCE_CHECKLIST: dict[str, list[str]] = {
    "空调": [
        "核对书面保修凭证：确认本次维修及更换配件的质保期（常见为 3–12 个月）与售后联系方式。",
        "查验旧件与耗材：如更换电容、压缩机等部件，要求保留旧件查验并核对新件型号。",
        "查看仪表读数：加氟或制冷维修后，要求师傅展示压力表/电流表读数并说明是否在正常范围。",
        "现场开机试运行 15 分钟：确认出风口冷风温差明显、外机无异常剧烈震动、室内机排水顺畅无滴水。",
        "如涉及高空作业：确认已按规范佩戴安全绳，并核对高空作业费是否按楼层明码标价。",
    ],
    "洗衣机": [
        "核对书面保修凭证：写明更换配件名称、收费明细与保修期限（常见为 3–12 个月）。",
        "查验换下的旧件：要求展示拆下的旧排水阀/电机/电脑板，确认确实已更换为全新配件。",
        "现场完整试机一次：测试进水、洗涤、排水、高速脱水全流程，确认无故障码弹出。",
        "检查底部与接口渗漏：排水与进水接口用纸巾擦拭确认无渗水、无积水。",
        "确认运行平稳：脱水时听机身有无异常撞击声或尖锐异响。",
    ],
    "热水器": [
        "核对书面保修凭证：记录更换配件型号、保修期以及发票/收据明细。",
        "查验旧件与安全配件：若更换镁棒、加热管或安全阀，现场核对拆下旧件状态与新件规格。",
        "漏电与通水安全测试：通水加压后检查进出水管与安全阀无滴漏，测试漏电保护插头动作正常。",
        "升温实测：开机加热观察温度显示正常上升、达到设定温度后可自动保温停止。",
        "燃气热水器额外确认：检查烟道连接密封完好、点火顺畅且无燃气异味。",
    ],
    "冰箱": [
        "核对书面保修凭证：确认压缩机、温控器或加氟保修时长及再次漏氟的处理方案。",
        "查验旧件与焊点：若涉及补漏或换压缩机，检查焊接口平整无油渍，核对旧件。",
        "查验抽真空与仪表过程：加氟前应先查漏并抽真空，要求师傅说明故障漏点位置。",
        "通电观察降温：开机 30–60 分钟后确认箱体两侧微热散热正常、冷藏/冷冻室开始明显降温。",
        "确认门封与异响：检查门封条贴合严密，压缩机启停平稳无高频共振异响。",
    ],
    "油烟机": [
        "核对书面保修凭证：注明电机、开关或电容等更换配件的保修时长及费用明细。",
        "查验旧件与清洗效果：更换配件需出示旧件；拆机清洗后检查风轮油污已清理干净。",
        "逐档测试风速与灯光：低/中/高及爆炒档位切换灵敏，照明灯与触控/机械开关无失灵。",
        "测试吸力与排烟：用纸巾贴近进风口确认吸力明显，检查烟管接口及止逆阀不漏烟。",
        "检查噪音与安装稳固：高速运转时无叶轮刮擦声，挂板固定牢固无晃动。",
    ],
}

DEFAULT_DEMO_MODE = os.getenv("DEMO_MODE", "true").lower() not in {"0", "false", "no"}


def years_ago_iso(years: float, ref_date: date | None = None) -> str:
    """Return an ISO date string exactly `years` prior to `ref_date`."""
    today = ref_date or date.today()
    days = round(years * 365.25)
    return (today - timedelta(days=days)).isoformat()


def get_demo_presets(ref_date: date | None = None) -> list[dict[str, object]]:
    """Build the three hackathon demo presets with exact dynamic purchase dates."""
    return [
        {
            "preset_id": "ac_replace",
            "title": "案例一：空调换新",
            "badge": "建议换新",
            "badge_tone": "replace",
            "summary": "报价 ¥1,200｜残值 ¥1,400（占比 86%）｜超参考上限 ¥500",
            "sample_image_url": "/samples/sample_ac_replace.png",
            "sample_filename": "sample_ac_replace.png",
            "needs_manual_entry": False,
            "warning": None,
            "quote": {
                "total_amount": 1200.0,
                "items": [
                    {
                        "name": "加氟",
                        "description": "空调制冷剂补充",
                        "quantity": 1,
                        "unit_price": 800.0,
                        "amount": 800.0,
                        "confidence": 0.96,
                    },
                    {
                        "name": "上门费",
                        "description": "上门开机检测",
                        "quantity": 1,
                        "unit_price": 100.0,
                        "amount": 100.0,
                        "confidence": 0.98,
                    },
                    {
                        "name": "高空作业",
                        "description": "外机高空作业费",
                        "quantity": 1,
                        "unit_price": 300.0,
                        "amount": 300.0,
                        "confidence": 0.95,
                    },
                ],
            },
            "item": {
                "name": "客厅 1.5 匹变频空调",
                "category": "空调",
                "purchase_date": years_ago_iso(6.0, ref_date),
                "purchase_price": 3500.0,
                "expected_life_years": 10.0,
                "repair_count": 1,
            },
        },
        {
            "preset_id": "washer_repair",
            "title": "案例二：洗衣机维修",
            "badge": "建议修",
            "badge_tone": "repair",
            "summary": "报价 ¥300｜残值 ¥1,500（占比 20%）｜剩余寿命 6 年",
            "sample_image_url": "/samples/sample_washer_repair.png",
            "sample_filename": "sample_washer_repair.png",
            "needs_manual_entry": False,
            "warning": None,
            "quote": {
                "total_amount": 300.0,
                "items": [
                    {
                        "name": "更换排水阀",
                        "description": "滚筒洗衣机排水阀组件更换",
                        "quantity": 1,
                        "unit_price": 300.0,
                        "amount": 300.0,
                        "confidence": 0.97,
                    }
                ],
            },
            "item": {
                "name": "阳台 10kg 滚筒洗衣机",
                "category": "洗衣机",
                "purchase_date": years_ago_iso(4.0, ref_date),
                "purchase_price": 2500.0,
                "expected_life_years": 10.0,
                "repair_count": 0,
            },
        },
        {
            "preset_id": "blurry_quote",
            "title": "案例三：字迹模糊报价单",
            "badge": "切换手动录入",
            "badge_tone": "warning",
            "summary": "低置信度标黄提醒，支持补录金额或一键切手动录入",
            "sample_image_url": "/samples/sample_blurry_quote.png",
            "sample_filename": "sample_blurry_quote.png",
            "needs_manual_entry": True,
            "warning": "报价单图片字迹模糊，部分项目名称或金额置信度偏低，请直接补充修改或切换为手动录入。",
            "quote": {
                "total_amount": None,
                "items": [
                    {
                        "name": "清洗内胆",
                        "description": "字迹模糊，金额无法确认，请手工补录",
                        "quantity": 1,
                        "unit_price": None,
                        "amount": None,
                        "confidence": 0.42,
                    },
                    {
                        "name": "更换未知配件（模糊）",
                        "description": "原图污渍遮挡，建议对照纸质单手填",
                        "quantity": 1,
                        "unit_price": None,
                        "amount": None,
                        "confidence": 0.25,
                    },
                ],
            },
            "item": {
                "name": "卫生间储水式电热水器",
                "category": "热水器",
                "purchase_date": years_ago_iso(3.0, ref_date),
                "purchase_price": 1800.0,
                "expected_life_years": 8.0,
                "repair_count": 0,
            },
        },
    ]
