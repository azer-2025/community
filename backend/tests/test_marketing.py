"""营销内容（B2-58、B2-59）：违禁词检查，拼给模型的消息，三稿并发生成与「提示：」行拆分。"""

import asyncio
import json

import httpx
import pytest

from app.agent import llm
from app.models.merchant import Merchant, MerchantStore
from app.models.shop import ShopProduct
from app.services import marketing
from app.services.marketing import Brief, check, draft, message


def words(text: str) -> list[tuple[str, str]]:
    return [(f["word"], f["category"]) for f in check(text)]


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("热干面 7 元一碗，早上 6 点开门。", []),
        ("全城最好吃的热干面", [("全城最", "绝对化用语")]),  # 「最好」和「全城最」重叠，只标前面的
        ("全网最低价，吃了能减肥", [("全网最低", "绝对化用语"), ("减肥", "功效用语")]),
        ("第一次来的街坊送一杯蛋酒", []),
        ("我们是社区第一家，第一次来打九折", [("第一", "绝对化用语")]),
        ("物业指定合作商户，转发集赞送豆皮", [("物业指定", "背书与诱导"), ("转发集赞", "背书与诱导")]),
        ("100%纯天然无添加", [("100%", "绝对化用语"), ("纯天然无添加", "功效用语")]),
    ],
)
def test_check(text, expected):
    assert words(text) == expected


def test_check_positions():
    text = "鲜多多：全网最低，最新鲜"
    assert [(f["start"], f["end"], text[f["start"] : f["end"]]) for f in check(text)] == [
        (4, 8, "全网最低"),
        (9, 12, "最新鲜"),
    ]


def shop(stores: int = 1):
    m = Merchant(name="鲜多多生鲜", category="生鲜")
    s = [
        MerchantStore(name="鲜多多生鲜（东门店）", address="东门 3 号", hours="07:00–21:00"),
        MerchantStore(name="鲜多多生鲜（南门店）", address="南门 1 号", hours="07:00–21:00"),
    ][:stores]
    return m, s


def test_message_one_store():
    m, s = shop()
    products = [ShopProduct(name="洪湖莲藕", price_fen=990), ShopProduct(name="青菜", price_fen=200)]
    brief = Brief("moments", "实在", promo="周六周日两天", points="粉藕，适合煨汤")
    msg = message(m, s, products, brief)
    head = (
        "渠道：朋友圈。风格：实在。店名：鲜多多生鲜（东门店）。经营类别：生鲜。商品：洪湖莲藕 9.9 元、青菜 2 元。"
        "这次推：周六周日两天。卖点：粉藕，适合煨汤。地址：东门 3 号。营业时间：07:00–21:00。"
    )
    assert msg.startswith(head)
    # D-238：后面跟一段硬约束，模型不许编、不许写敏感信息
    assert "必须做到：" in msg
    assert "〔待补：…〕" in msg and "手机号" in msg


def test_message_all_stores_and_missing():
    """全部门店用商户名、地址都列上；没填的卖点、没价格的商品不写，让模型写〔待补〕。"""
    m, s = shop(2)
    msg = message(m, s, [ShopProduct(name="砂糖橘", price_fen=None)], Brief("douyin"))
    head = (
        "渠道：抖音脚本。风格：亲切。店名：鲜多多生鲜。经营类别：生鲜。商品：砂糖橘。"
        "地址：东门 3 号；南门 1 号。营业时间：07:00–21:00。"
    )
    assert msg.startswith(head) and "必须做到：" in msg


def test_draft_splits_hint():
    d = draft("阿芳水果这周到了橙子。\n吃了美白。\n提示：删了「全城最甜」（绝对化用语）。\n")
    assert d["body"] == "阿芳水果这周到了橙子。\n吃了美白。"
    assert d["hint"] == "删了「全城最甜」（绝对化用语）。"  # 提示里提到的违禁词不算
    assert [f["word"] for f in d["flagged"]] == ["美白"]
    assert draft("只有一行")["hint"] == ""


def test_generate(monkeypatch):
    seen = []
    replies = iter(["甲稿", "乙稿，全网最低", "丙稿\n提示：地址请补上"])

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        seen.append(body)
        return httpx.Response(200, json={"choices": [{"message": {"content": next(replies)}}]})

    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test-key")

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await marketing.generate(http, "渠道：朋友圈。店名：测试。")

    drafts = asyncio.run(run())
    assert len(seen) == 3
    assert seen[0]["messages"][0]["content"].startswith("你是汉阳澍社区商户端「营销内容」里的文案助手")
    assert seen[0]["messages"][1] == {"role": "user", "content": "渠道：朋友圈。店名：测试。"}
    assert sorted(d["body"] for d in drafts) == ["丙稿", "乙稿，全网最低", "甲稿"]
    assert sorted(len(d["flagged"]) for d in drafts) == [0, 0, 1]
    assert {d["hint"] for d in drafts} == {"", "地址请补上"}


def test_generate_errors_raise(monkeypatch):
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test-key")

    async def run():
        transport = httpx.MockTransport(lambda r: httpx.Response(502))
        async with httpx.AsyncClient(transport=transport) as http:
            await marketing.generate(http, "x")

    with pytest.raises(httpx.HTTPStatusError):
        asyncio.run(run())


def test_draft_hint_in_the_middle():
    """模型把「提示：」放在抖音镜头前面：照样拿出来，提示里提到的违禁词不算稿子的（B5-54 抽查时发现）。"""
    d = draft(
        "周记卤味这周卤鸭翅 42 元一斤。\n提示：删了「吃了能美白」（食品不能写功效）。\n"
        "1｜3秒｜店门口｜这周鸭翅有活动\n建议配乐：轻快",
        "douyin",
    )
    assert d["hint"] == "删了「吃了能美白」（食品不能写功效）。"
    assert "提示" not in d["body"] and d["flagged"] == []
    assert [s["line"] for s in d["shots"]] == ["这周鸭翅有活动"]
