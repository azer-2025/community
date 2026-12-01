"""营销文案的输入脱敏与自查（D-242）：

1. 商户填的东西先脱敏再送模型（手机号、证件号、卡号、微信号、邮箱），门店电话不脱敏；
2. 违禁词、编出来的价格电话，生成后自查一遍，只改有问题的地方再交一稿；
3. 缺信息（价格、时间、地址）和稿子里的〔待补〕抽成「请继续填写」；
4. 编出来的催促/限量/年限/口碑单独提示（不改稿、不多花钱）。

模型全部用 MockTransport 模拟，不连外网。
"""

import asyncio
import json
from types import SimpleNamespace

import httpx
import pytest

from app.agent import llm
from app.rules import marketing as rules
from app.services import marketing


def merchant(category: str = "餐饮"):
    return SimpleNamespace(name="老街坊早餐铺", category=category)


def store(name: str = "老街坊早餐铺", phone: str = "02788886666", address: str = "汉阳澍社区东门对面"):
    return SimpleNamespace(name=name, phone=phone, address=address, hours="06:00-13:00")


def product(name: str = "热干面", price_fen: int = 700):
    return SimpleNamespace(name=name, price_fen=price_fen)


def brief(promo: str = "", points: str = "", channel: str = "moments") -> marketing.Brief:
    return marketing.Brief(channel, "实在", promo, points, [])


# ---- 脱敏 ----


def test_mask_phone_but_keep_store_phone():
    """个人号码要打码；门店自己对外公布的电话要留着，否则稿子里永远写不上订餐电话。"""
    text = "有问题打 13812345678，店里电话 02788886666"
    masked, found = marketing.mask_sensitive(text, allow={"02788886666"})
    assert "13812345678" not in masked and rules.MASK["phone"] in masked
    assert "02788886666" in masked
    assert [f["kind"] for f in found] == ["phone"]


def test_idcard_not_mistaken_for_bank_card():
    """18 位身份证要先按证件号处理，不能被 16～19 位的银行卡规则先吃掉。"""
    masked, found = marketing.mask_sensitive("身份证 420105199001011234")
    assert rules.MASK["idcard"] in masked and "420105199001011234" not in masked
    assert [f["kind"] for f in found] == ["idcard"]


@pytest.mark.parametrize(
    ("text", "kind"),
    [
        ("微信：abc_12345", "wechat"),
        ("vx: shop2026", "wechat"),
        ("邮箱 laojiefang@example.com", "email"),
        ("卡号 6222021234567890123", "bank"),
    ],
)
def test_mask_other_sensitive(text, kind):
    masked, found = marketing.mask_sensitive(text)
    assert rules.MASK[kind] in masked
    assert [f["kind"] for f in found] == [kind]


def test_sensitive_text_never_reaches_the_model():
    """拼给模型的用户消息里，不能出现商户写的手机号。"""
    msg = marketing.message(
        merchant(), [store()], [product()], brief(promo="有问题打 13812345678", points="芝麻酱自己磨的")
    )
    assert "13812345678" not in msg
    assert rules.MASK["phone"] in msg


# ---- 输入拦截 ----


def test_scan_brief_finds_banned_intents_and_sensitive():
    s = marketing.scan_brief("全网最低价的热干面，隔壁那家不正宗", "转发朋友圈送蛋挞，打我电话 13812345678")
    assert "全网最低" in s["banned"]
    assert "贬低同行" in s["intents"] and "诱导分享" in s["intents"]
    assert s["sensitive"] and s["sensitive"][0]["kind"] == "phone"
    assert "13812345678" not in s["promo"]


def test_message_carries_hard_constraints():
    """违禁词要变成给模型的硬约束，光脱敏不够。"""
    s = marketing.scan_brief("全网最低价", "")
    msg = marketing.message(merchant(), [store()], [product()], brief("全网最低价"), screen=s)
    assert "正文里绝对不能出现这些词：全网最低" in msg
    assert "〔待补：…〕" in msg
    assert "只写稿子，不要开场白" in msg


def test_message_tells_model_to_explain_intent_only_in_hint():
    s = marketing.scan_brief("隔壁那家不正宗", "")
    msg = marketing.message(merchant(), [store()], [product()], brief("隔壁那家不正宗"), screen=s)
    assert "违规写法" in msg and "提示：" in msg


# ---- 缺信息 ----


def test_missing_fields_price_when_where():
    assert "价格" in marketing.missing_fields(brief("新到了莲藕"), [], [store()])
    assert "时间或活动期" in marketing.missing_fields(brief("新到了莲藕"), [], [store()])
    no_address = SimpleNamespace(name="店", phone="", address="", hours="")
    assert "门店地址" in marketing.missing_fields(brief("莲藕 9.9 元，周六有"), [], [no_address])


def test_missing_fields_empty_when_complete():
    assert marketing.missing_fields(brief("热干面 7 元，每天早上 6 点开门"), [product()], [store()]) == []


def test_needs_of_reads_placeholders():
    assert marketing.needs_of("标题：热干面\n〔待补：价格〕\n〔待补：门店地址〕") == ["价格", "门店地址"]
    assert marketing.needs_of("没有占位") == []


# ---- 编造嫌疑 ----


def test_claims_check_flags_unmentioned_claims():
    out = marketing.claims_check("卖完为止，每天只做 100 斤，街坊都爱来", "")
    assert any("卖完" in w for w in out)
    assert any("每天只" in w for w in out)
    assert any("街坊都" in w for w in out)


def test_claims_check_catches_paraphrase():
    """实测模型会把「卖完为止」改写成「卖完就没了」：词表要写主干，否则漏。"""
    out = marketing.claims_check("每天做 100 斤，卖完就没了", "每天只做 100 斤，卖完为止")
    assert any("每天做" in w for w in out)


def test_claims_check_allows_what_merchant_said():
    given = "卖完为止，每天只做 100 斤"
    assert marketing.claims_check("卖完为止，每天只做 100 斤", given) == []


def test_claims_check_ignores_plain_copy():
    assert marketing.claims_check("热干面 7 元一碗，早上 6 点开门", "") == []


# ---- 生成后的自查与修稿 ----


def test_problems_of_flags_banned_and_fake_price():
    d = marketing.draft("全网最低！热干面 88 元。")
    problems = marketing.problems_of(d, merchant(), [store()], [product(700)], brief("热干面 7 元"))
    assert any("全网最低" in p for p in problems)
    assert any("88" in p for p in problems)


def test_problems_of_clean_draft():
    d = marketing.draft("热干面 7 元一碗，早上 6 点开门。")
    assert marketing.problems_of(d, merchant(), [store()], [product(700)], brief("热干面 7 元")) == []


def test_fix_draft_returns_cleaner_draft(monkeypatch):
    replies = iter(["热干面 7 元一碗。\n提示：删了「全网最低」"])

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        assert body["messages"][-1]["role"] == "user"
        assert "只改这几处" in body["messages"][-1]["content"]
        return httpx.Response(200, json={"choices": [{"message": {"content": next(replies)}}]})

    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test-key")
    d = marketing.draft("全网最低！热干面 7 元。")

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await marketing.fix_draft(http, "用户消息", d, ["「全网最低」是违禁词"], "moments")

    fixed = asyncio.run(run())
    assert fixed["flagged"] == []
    assert "全网最低" not in fixed["body"]
    assert "删了" in fixed["hint"]


def test_fix_draft_keeps_original_when_model_fails(monkeypatch):
    """上游报错就保留原稿，不能让整次生成失败。"""

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(500)

    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "test-key")
    d = marketing.draft("全网最低！热干面 7 元。")

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            return await marketing.fix_draft(http, "用户消息", d, ["违禁词"], "moments")

    assert asyncio.run(run()) is None


def test_fix_draft_without_key_keeps_original(monkeypatch):
    monkeypatch.setattr(llm, "DEEPSEEK_API_KEY", "")
    d = marketing.draft("全网最低！热干面 7 元。")

    async def run():
        async with httpx.AsyncClient(transport=httpx.MockTransport(lambda r: httpx.Response(200))) as http:
            return await marketing.fix_draft(http, "用户消息", d, ["违禁词"], "moments")

    assert asyncio.run(run()) is None
