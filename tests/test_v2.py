from io import BytesIO

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from backend import config, database, main, ocr, services


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test.db")
    monkeypatch.setattr(main, "UPLOADS_DIR", tmp_path / "uploads")
    with TestClient(main.app) as c:
        yield c


def assess(client, rows, **extra):
    data = dict(
        item=config.get_demo_presets()[0]["item"], quote_items=rows, save_record=False
    )
    response = client.post("/api/assess", json=data | extra)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize(
    "value,expected",
    [
        ("免费", 0),
        ("80～120元", None),
        ("80-120元", None),
        ("¥1,200.00", 1200),
        ("-50元", -50),
        ("优惠50元", -50),
        ("3米", 3),
        ("2件", 2),
        ("60%", None),
    ],
)
def test_normalize(value, expected):
    assert ocr._sanitize_number(value) == expected


def test_review(client):
    out = assess(client, [dict(name="清洗")], save_record=True)
    assert out["decision"]["total_quote_amount"] is None
    assert out["quote_items"][0]["amount"] is None
    assert "¥0" not in out["family_summary"]
    assert not out["record_id"]
    assert (
        assess(client, [dict(name="清洗", amount=0)])["decision"]["suggestion"]
        == "repair"
    )
    q = dict(name="清洗", amount=100, confidence=0.3)
    assert assess(client, [q])["decision"]["suggestion"] == "pending"
    assert (
        assess(client, [q | {"confirmed": True}])["decision"]["suggestion"] == "repair"
    )
    assert assess(client, [q], total_amount=150)["decision"]["suggestion"] == "pending"
    assert assess(client, [q], item={"category": "空调"})["depreciation"] is None


def test_units_discounts_and_totals(client):
    out = assess(
        client,
        [
            dict(name="铜管", unit="米", quantity=3, amount=300),
            dict(name="优惠", amount=-50),
            dict(name="合计", amount=250),
        ],
    )
    assert out["decision"]["total_quote_amount"] == 250
    assert out["coverage"]["money"] == 100
    assert out["quote_items"][0]["ref_range"]["high"] == 360
    assert out["decision"]["estimated_overpay"] == 0
    assert not assess(client, [dict(name="铜管", amount=300)])["quote_items"][0][
        "matched"
    ]


def test_ambiguous_and_repeat(client):
    out = assess(
        client,
        [
            dict(name="加氟+清洗", amount=460),
            dict(name="上门费", amount=100),
            dict(name="检测费", amount=100),
        ],
    )
    assert out["coverage"]["matched"] == 2
    assert out["coverage"]["unknown"] == 460
    assert any("重叠" in risk["label"] for risk in out["risks"])
    assert "待核实" in out["family_summary"]
    assert out["decision"]["estimated_overpay"] == 0


def test_negotiation(client):
    item = config.get_demo_presets()[0]["item"] | {
        "purchase_date": config.years_ago_iso(9)
    }
    d = assess(client, [dict(name="上门费", amount=80)], item=item)["decision"]
    assert d["target_negotiate_price"] <= 80


@pytest.mark.parametrize(
    "price,label", [(1200, "replace"), (700, "negotiate"), (400, "repair")]
)
def test_sim(client, price, label):
    r = client.post(
        "/api/simulate",
        json=dict(
            item=config.get_demo_presets()[0]["item"],
            repair=price,
            years=2,
            new=3000,
            recovery=200,
            subsidy=0,
            life=10,
        ),
    ).json()
    assert r["decision"]["suggestion"] == label
    assert r["replace"] == 280 and r["repair"] == price / 2
    assert r["balance"] == round(price / 280, 2)


def test_cleanup(client):
    image = BytesIO()
    Image.new("RGB", (100, 100)).save(image, "PNG")
    parsed = client.post(
        "/api/quote/parse",
        files={"file": ("washer.png", image.getvalue(), "image/png")},
        data={"demo_mode": True},
    ).json()
    assert parsed["mode"] == "fallback"
    path = parsed["raw_image_path"]
    reuse = [
        assess(
            client,
            [dict(name="上门费", amount=30)],
            raw_image_path=path,
            save_record=True,
        )["record_id"]
        for _ in range(2)
    ]
    for i, r in enumerate(reuse):
        client.delete("/api/records/" + str(r))
        assert client.get(path).status_code == (200 if not i else 404)


def test_chat(client, monkeypatch):
    query = dict(text="加氟多少钱", category="空调", lines=[], tone="礼貌询问")
    assert "制冷剂" in client.post("/api/chat", json=query).json()["reply"]
    monkeypatch.setenv("OPENAI_API_KEY", "test")

    async def mock_reply(prompt):
        return "师傅，请说明具体用量。"

    monkeypatch.setattr(services, "complete", mock_reply)
    assert (
        client.post("/api/chat", json=query | {"online": True}).json()["mode"]
        == "AI 生成"
    )

    async def mock_reply_with_term(prompt):
        return "师傅，请问换完配件保修 3 个月还是 1 年？这 2 项收费能分开写吗？"

    monkeypatch.setattr(services, "complete", mock_reply_with_term)
    assert (
        client.post("/api/chat", json=query | {"online": True}).json()["mode"]
        == "AI 生成"
    )

    async def mock_reply_with_money(prompt):
        return "师傅，这个项目最多收 300 元，不能再高了。"

    monkeypatch.setattr(services, "complete", mock_reply_with_money)
    assert (
        "离线" in client.post("/api/chat", json=query | {"online": True}).json()["mode"]
    )

    async def timeout(prompt):
        raise TimeoutError()

    monkeypatch.setattr(services, "complete", timeout)
    assert (
        "离线" in client.post("/api/chat", json=query | {"online": True}).json()["mode"]
    )


def test_bracket_note_matching(client):
    out = assess(
        client,
        [
            dict(name="加氟（R32）", amount=500),
            dict(name="高空作业费（6楼）", amount=300),
            dict(name="加氟（含清洗）", amount=600),
        ],
    )
    items = {q["name"]: q for q in out["quote_items"]}
    assert items["加氟（R32）"]["matched"] and items["加氟（R32）"]["verdict"] == "suspicious"
    assert items["高空作业费（6楼）"]["matched"] and items["高空作业费（6楼）"]["verdict"] == "suspicious"
    assert not items["加氟（含清洗）"]["matched"]


def test_allowed_hosts_config(monkeypatch):
    monkeypatch.delenv("ALLOW_LAN_ACCESS", raising=False)
    monkeypatch.delenv("ALLOWED_HOSTS", raising=False)
    assert main._get_allowed_hosts() == ["localhost", "127.0.0.1", "testserver"]
    monkeypatch.setenv("ALLOW_LAN_ACCESS", "true")
    assert main._get_allowed_hosts() == ["*"]
    monkeypatch.delenv("ALLOW_LAN_ACCESS", raising=False)
    monkeypatch.setenv("ALLOWED_HOSTS", "127.0.0.1,192.168.1.10")
    assert main._get_allowed_hosts() == ["127.0.0.1", "192.168.1.10"]


def test_demo_isolation(client):
    for preset in config.get_demo_presets():
        result = assess(
            client,
            preset["quote"]["items"],
            item=preset["item"],
            demo=True,
            save_record=True,
        )
        assert result["record_id"] is None
    assert client.get("/api/records").json() == []


def test_structured_ocr():
    result = ocr._normalize_model_output(
        {
            "category": "冰箱",
            "items": [
                dict(name="加氟", amount="80-120元"),
                dict(name="优惠", amount=50),
                dict(name="合计", amount=300),
            ],
        },
        "",
    )
    assert result.items[0].amount is None and result.items[1].amount == -50
    assert len(result.items) == 2 and result.suggested_item["category"] == "冰箱"
