"""AI 配图不画错商品（D-237）：外观优先的提示词、生成后看图校验、两次不对的退路。

不连外网、不花钱：生成和校验都换成假的。真模型的准确率由 `python -m app.agent.image_eval` 在测试服务器上跑。
"""

import httpx
import pytest
from fastapi import HTTPException

from app.models.marketing import MarketingContent
from app.models.merchant import Merchant
from app.models.shop import ShopProduct
from app.rules import marketing as rules
from app.services import marketing


def content(channel="xhs") -> MarketingContent:
    return MarketingContent(channel=channel, body="热干面 7 元一碗")


def product(name: str) -> ShopProduct:
    return ShopProduct(name=name, price_fen=700, store_id=1)


def merchant(category="生鲜") -> Merchant:
    return Merchant(name="鲜多多生鲜", category=category)


# ---- 外观词 ----


def test_look_of_uses_appearance_not_name():
    """「洪湖莲藕」不能直接丢给模型（它会画成白萝卜），要换成外形描述。"""
    look = marketing.look_of(product("洪湖莲藕"), "生鲜")
    assert "藕" in look and "孔" in look
    assert "洪湖" not in look  # 地名对模型没有信息量，反而会误导


def test_look_of_falls_back_to_category():
    look = marketing.look_of(product("某某特产"), "生鲜")
    assert look == marketing.CATEGORY_LOOKS["生鲜"]


def test_every_demo_category_has_a_look():
    """演示商户的 5 个经营类别都要有兜底外观，否则新类别一来就退回「一件外形清晰的商品」。"""
    for category in ("餐饮", "生鲜", "便利店", "烘焙", "理发美容", "洗衣"):
        assert marketing.look_of(None, category) != "一件外形清晰的商品"


# ---- 提示词 ----


def test_prompt_draws_one_product_only():
    """多件商品拼在一条提示词里，模型会把它们搅成一团；只画第一样。"""
    prompt = marketing.image_prompt(
        merchant(), [product("洪湖莲藕"), product("土鸡蛋"), product("青菜")], content()
    )
    assert "孔" in prompt  # 莲藕的外形
    assert "土鸡蛋" not in prompt and "青菜" not in prompt
    assert "占画面一半以上" in prompt
    assert "不要出现任何文字" in prompt


def test_strict_prompt_forbids_collage():
    strict = marketing.image_prompt(merchant(), [product("洪湖莲藕")], content(), strict=True)
    assert "只画这一样" in strict and "不要拼盘" in strict


def test_scene_prompt_has_no_product():
    """退成场景图时绝对不能提商品名：提了模型就会画那件商品，又回到画错的老问题。"""
    prompt = marketing.image_prompt(merchant(), [product("洪湖莲藕")], content(), scene_only=True)
    assert "莲藕" not in prompt and "孔" not in prompt
    assert "社区小店的宣传配图" in prompt


# ---- 校验结果解析 ----


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ('{"what":"一节藕","match":true,"why":"有孔"}', (True, "一节藕")),
        ('```json\n{"what":"一根白萝卜","match":false,"why":"没有孔"}\n```', (False, "一根白萝卜")),
        ('好的，我的判断是：{"what":"山药","match":false,"why":"细长"}', (False, "山药")),
    ],
)
def test_parse_verdict_reads_json_anywhere(text, expected):
    assert marketing.parse_verdict(text) == expected


@pytest.mark.parametrize("text", ["我觉得挺像的", "", '{"what":"藕"', "[]"])
def test_parse_verdict_fails_closed(text):
    """看不懂就当没画对：错的图不能放出去。"""
    ok, what = marketing.parse_verdict(text)
    assert ok is False and what


# ---- 生成 + 校验的循环 ----


class FakeGen:
    """假的生成：记下每次的提示词，返回固定的字节。"""

    def __init__(self, data: bytes = b"fake-png"):
        self.data = data
        self.prompts: list[str] = []

    def __call__(self, http, db, prompt, c):
        self.prompts.append(prompt)
        return self.data


def test_first_attempt_pass_generates_once(monkeypatch):
    gen = FakeGen()
    monkeypatch.setattr(marketing, "one_image", gen)
    monkeypatch.setattr(marketing, "verify_image", lambda *a: (True, "一节藕"))
    data, kind = marketing.generate_checked(None, None, merchant(), [product("洪湖莲藕")], content(), "product")
    assert (data, kind) == (b"fake-png", "product")
    assert len(gen.prompts) == 1


def test_wrong_twice_in_auto_mode_falls_back_to_scene(monkeypatch):
    gen = FakeGen()
    monkeypatch.setattr(marketing, "one_image", gen)
    monkeypatch.setattr(marketing, "verify_image", lambda *a: (False, "白萝卜"))
    _, kind = marketing.generate_checked(None, None, merchant(), [product("洪湖莲藕")], content(), "auto")
    assert kind == "scene"
    assert len(gen.prompts) == rules.IMAGE_ATTEMPTS + 1  # 最后一次是场景图
    assert "莲藕" not in gen.prompts[-1]
    assert "只画这一样" in gen.prompts[1]  # 第二次用了更严格的提示词


def test_wrong_twice_in_product_mode_raises(monkeypatch):
    """只出商品图时，宁可报错也不给一张画错的图。"""
    monkeypatch.setattr(marketing, "one_image", FakeGen())
    monkeypatch.setattr(marketing, "verify_image", lambda *a: (False, "白萝卜"))
    with pytest.raises(HTTPException) as e:
        marketing.generate_checked(None, None, merchant(), [product("洪湖莲藕")], content(), "product")
    assert e.value.status_code == 422
    assert "白萝卜" in e.value.detail  # 告诉商户画成了什么


def test_verify_unavailable_does_not_block(monkeypatch):
    """校验不可用（没配百炼密钥）时不拦，照常出图——少一道校验好过整个功能不可用。"""
    gen = FakeGen()
    monkeypatch.setattr(marketing, "one_image", gen)
    monkeypatch.setattr(marketing, "verify_image", lambda *a: (None, "校验不可用"))
    _, kind = marketing.generate_checked(None, None, merchant(), [product("洪湖莲藕")], content(), "product")
    assert kind == "product"
    assert len(gen.prompts) == 1


def test_verify_image_returns_none_without_key(monkeypatch):
    """没配百炼密钥：记一条警告、返回 None，不抛给业务。"""

    def boom(*args, **kwargs):
        raise RuntimeError("未设置环境变量 DASHSCOPE_API_KEY")

    monkeypatch.setattr(marketing.vision, "describe_bytes", boom)
    assert marketing.verify_image(None, None, b"x", "洪湖莲藕") == (None, "校验不可用")


def test_verify_image_transport_error_propagates(monkeypatch):
    """网络层的错不吞：让调用方按「生成失败」处理，别记成「画对了」。"""

    def boom(*args, **kwargs):
        raise httpx.ConnectError("不通", request=httpx.Request("POST", "https://dashscope.test"))

    monkeypatch.setattr(marketing.vision, "describe_bytes", boom)
    with pytest.raises(httpx.ConnectError):
        marketing.verify_image(None, None, b"x", "洪湖莲藕")


def test_scene_mode_skips_verify(monkeypatch):
    gen = FakeGen()
    monkeypatch.setattr(marketing, "one_image", gen)
    called: list[str] = []
    monkeypatch.setattr(marketing, "verify_image", lambda *a: called.append("x") or (True, ""))
    _, kind = marketing.generate_checked(None, None, merchant(), [product("洪湖莲藕")], content(), "scene")
    assert kind == "scene" and called == []


def test_image_mode_falls_back_on_bad_config(monkeypatch):
    monkeypatch.setattr(marketing.config, "MARKETING_IMAGE_MODE", "写错了")
    assert marketing.image_mode() == rules.IMAGE_MODE_DEFAULT
    for mode in rules.IMAGE_MODES:
        monkeypatch.setattr(marketing.config, "MARKETING_IMAGE_MODE", mode)
        assert marketing.image_mode() == mode
