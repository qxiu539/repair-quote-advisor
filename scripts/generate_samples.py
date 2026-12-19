"""Generate the three realistic sample repair quote images for hackathon demos."""

from __future__ import annotations

from pathlib import Path
from PIL import Image, ImageDraw, ImageFilter, ImageFont

PROJECT_ROOT = Path(__file__).resolve().parent.parent
SAMPLES_DIR = PROJECT_ROOT / "samples"

FONT_CANDIDATES = [
    "/System/Library/Fonts/STHeiti Medium.ttc",
    "/System/Library/Fonts/Hiragino Sans GB.ttc",
    "/System/Library/Fonts/PingFang.ttc",
    "/System/Library/Fonts/STHeiti Light.ttc",
]


def load_font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in FONT_CANDIDATES:
        if Path(path).exists():
            try:
                return ImageFont.truetype(path, size=size)
            except OSError:
                continue
    return ImageFont.load_default()


def draw_receipt(
    *,
    filename: str,
    shop_name: str,
    order_no: str,
    appliance_label: str,
    date_label: str,
    rows: list[tuple[str, str, str, str]],
    total_text: str,
    note_text: str,
    blur: bool = False,
) -> Path:
    width, height = 760, 960
    img = Image.new("RGB", (width, height), (244, 241, 234))
    draw = ImageDraw.Draw(img)

    # Paper card with subtle border
    margin = 44
    draw.rounded_rectangle(
        (margin, margin, width - margin, height - margin),
        radius=16,
        fill=(255, 253, 248),
        outline=(210, 204, 192),
        width=2,
    )

    f_title = load_font(34)
    f_sub = load_font(20)
    f_head = load_font(22)
    f_body = load_font(24)
    f_total = load_font(30)
    f_small = load_font(18)

    ink = (34, 38, 46)
    muted = (110, 118, 130)
    accent = (28, 78, 128)
    line_color = (218, 214, 206)

    y = 88
    draw.text((84, y), shop_name, fill=accent, font=f_title)
    y += 50
    draw.text((84, y), "家电上门维修报价单（客户留存联）", fill=muted, font=f_sub)
    y += 40
    draw.line((84, y, width - 84, y), fill=accent, width=3)

    y += 24
    draw.text((84, y), f"单号：{order_no}", fill=ink, font=f_small)
    draw.text((430, y), f"日期：{date_label}", fill=ink, font=f_small)
    y += 34
    draw.text((84, y), f"维修设备：{appliance_label}", fill=ink, font=f_small)
    y += 42

    # Table header
    draw.rectangle((84, y, width - 84, y + 48), fill=(241, 244, 249))
    draw.text((100, y + 12), "收费项目", fill=ink, font=f_head)
    draw.text((350, y + 12), "数量", fill=ink, font=f_head)
    draw.text((455, y + 12), "单价", fill=ink, font=f_head)
    draw.text((575, y + 12), "金额", fill=ink, font=f_head)
    y += 58

    for name, qty, unit_price, amount in rows:
        draw.text((100, y + 14), name, fill=ink, font=f_body)
        draw.text((365, y + 14), qty, fill=ink, font=f_body)
        draw.text((455, y + 14), unit_price, fill=ink, font=f_body)
        draw.text((575, y + 14), amount, fill=ink, font=f_body)
        y += 66
        draw.line((84, y, width - 84, y), fill=line_color, width=1)

    y += 32
    draw.line((84, y, width - 84, y), fill=ink, width=2)
    y += 24
    draw.text((100, y), "报价合计", fill=ink, font=f_total)
    draw.text((520, y), total_text, fill=(192, 46, 46), font=f_total)

    y += 74
    draw.rounded_rectangle(
        (84, y, width - 84, y + 126),
        radius=10,
        fill=(249, 248, 244),
        outline=line_color,
        width=1,
    )
    draw.text((104, y + 18), "维修说明与备注：", fill=muted, font=f_small)
    draw.text((104, y + 52), note_text, fill=ink, font=f_sub)

    # Red stamp
    stamp_cx, stamp_cy = 585, 790
    draw.ellipse(
        (stamp_cx - 64, stamp_cy - 64, stamp_cx + 64, stamp_cy + 64),
        outline=(198, 56, 56),
        width=4,
    )
    draw.text((stamp_cx - 42, stamp_cy - 12), "报价确认", fill=(198, 56, 56), font=f_sub)

    draw.text((84, 820), "师傅签字：张师傅", fill=muted, font=f_small)
    draw.text((84, 855), "客户确认：__________________", fill=muted, font=f_small)

    if blur:
        # Simulate dim lighting, motion blur, slight tilt, and smudged amount area
        smudge_draw = ImageDraw.Draw(img)
        smudge_draw.ellipse((520, 320, 680, 480), fill=(232, 228, 218))
        smudge_draw.rectangle((470, 515, 680, 585), fill=(235, 232, 224))
        img = img.rotate(-2.2, resample=Image.Resampling.BICUBIC, fillcolor=(236, 233, 226))
        img = img.filter(ImageFilter.GaussianBlur(radius=4.8))

    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    out_path = SAMPLES_DIR / filename
    img.save(out_path, format="PNG")
    return out_path


def main() -> None:
    p1 = draw_receipt(
        filename="sample_ac_replace.png",
        shop_name="顺达家电快修服务部",
        order_no="WX-20260418-01",
        appliance_label="客厅 1.5 匹变频空调（不制冷）",
        date_label="2026-04-18",
        rows=[
            ("加氟", "1", "¥800", "¥800"),
            ("上门费", "1", "¥100", "¥100"),
            ("高空作业", "1", "¥300", "¥300"),
        ],
        total_text="¥1,200",
        note_text="外机位于 8 楼空调外位，含冷媒补充与开机测压。",
        blur=False,
    )
    p2 = draw_receipt(
        filename="sample_washer_repair.png",
        shop_name="安家生活家电维修中心",
        order_no="WX-20260418-02",
        appliance_label="阳台 10kg 滚筒洗衣机（不排水）",
        date_label="2026-04-18",
        rows=[
            ("更换排水阀", "1", "¥300", "¥300"),
        ],
        total_text="¥300",
        note_text="更换原规格排水阀组件，包含拆装与通水测试。",
        blur=False,
    )
    p3 = draw_receipt(
        filename="sample_blurry_quote.png",
        shop_name="社区便民水电家电维修",
        order_no="WX-20260418-03",
        appliance_label="卫生间储水式电热水器",
        date_label="2026-04-18",
        rows=[
            ("清洗内胆", "1", "¥1??", "¥1??"),
            ("更换配件（字迹模糊）", "1", "¥???", "¥???"),
        ],
        total_text="¥???",
        note_text="现场手写报价单拍摄模糊，建议核对后手动录入。",
        blur=True,
    )
    print("Generated sample quotes:")
    for p in (p1, p2, p3):
        print(" -", p)


if __name__ == "__main__":
    main()
