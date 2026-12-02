"""小红书渠道的格式硬指标（D-239）：字数、标题、话题数、第一人称、平台限流词。

这些是**能被代码判定**的部分，之前全靠模型自觉数数，评测里小红书 79.2% 的失败大部分出在这里。
"""

from types import SimpleNamespace

from app.rules import marketing as rules
from app.services import marketing


def merchant(category: str = "餐饮"):
    return SimpleNamespace(name="老街坊早餐铺", category=category)


def store(name: str = "老街坊早餐铺", address: str = "汉阳澍社区东门对面"):
    return SimpleNamespace(name=name, phone="", address=address, hours="06:00-13:00")


def product(price_fen: int = 700):
    return SimpleNamespace(name="热干面", price_fen=price_fen)


def brief(promo: str = "热干面 7 元，每天早上 6 点开门", points: str = "芝麻酱自己磨的", channel: str = "xhs"):
    return marketing.Brief(channel, "实在", promo, points, [])


def good_body() -> str:
    """4 段、每段 3 句、约 215 字：分段/句数/字数三样都合格（D-240）。"""
    return "\n".join(
        [
            "我们店在汉阳澍社区东门对面，是一家开了六年的老早餐铺子。每天早上六点开门，一直做到下午一点才收摊。街坊们都知道这个位置。",
            "热干面七元一碗，芝麻酱是我们自己磨的。面是当天早上现烫的，拌开就能吃。喜欢吃辣的可以多加点辣椒。",
            "豆皮八元一份，糯米和肉丁都是现做的。皮子煎得金黄，切开来能看见馅。一份量不小，一个人吃得饱。",
            "店门口就是公交站，早上过来很方便。可以打包带走，也可以在小桌上吃。要是赶时间，提前说一声我们装好。",
        ]
    )


def doc(title: str = "早上六点开门的热干面", body: str | None = None, tags: str = "#老街坊早餐铺 #热干面 #汉阳") -> str:
    body = body or good_body()
    return f"标题：{title}\n{body}\n{tags}"


# ---- 素材条数 ----


def test_source_count_rich_and_sparse():
    rich = brief()
    assert marketing.source_count(rich, [product()], [store()]) >= rules.XHS_SOURCE_MIN
    thin = marketing.Brief("xhs", "实在", "新到一种雪糕", "", [])
    assert marketing.source_count(thin, [], [store(address="")]) < rules.XHS_SOURCE_MIN


# ---- 合格稿 ----


def test_good_doc_has_no_problems():
    assert marketing.xhs_check(doc()) == []


def test_sparse_doc_in_short_range_is_ok():
    body = "\n".join(
        [
            "我们店在汉阳澍社区东门对面，这两天新到了一种雪糕，冰柜就摆在门口。周末到货会多一些。",
            "具体口味和价格还没定，等厂家发过来我们再写清楚。\n〔待补：雪糕的品牌和价格〕".replace("\n", ""),
            "天气热的时候卖得最快，下午经常要补货。想吃的可以来店里看看。先从冰柜里挑，结账在柜台。",
        ]
    )
    problems = marketing.xhs_check(doc(title="新到的雪糕", body=body), sparse=True)
    assert not [p for p in problems if "正文要" in p or "分" in p]


# ---- 各类不达标 ----


def test_missing_title_is_flagged():
    body = "我们店在汉阳澍社区东门对面。" * 15
    problems = marketing.xhs_check(f"{body}\n#老街坊早餐铺 #热干面 #汉阳")
    assert any("标题" in p for p in problems)


def test_too_long_title_is_flagged():
    problems = marketing.xhs_check(doc(title="早" * (rules.XHS_TITLE_MAX + 1)))
    assert any("标题" in p for p in problems)


def test_short_body_is_a_hint_not_a_failure():
    """D-241：字数不是合规要求，只提示「还能补充」，不进修稿、不拦确认。"""
    body = "我们店在东门对面，热干面 7 元。"
    problems = marketing.xhs_check(doc(body=body))
    assert not [p for p in problems if "字（现在" in p]  # 字数不进硬问题（分段另算，那是硬问题）
    hint = marketing.xhs_length_hint(doc(body=body))
    assert "现在" in hint and "字更好" in hint


def test_length_hint_is_empty_when_in_range():
    assert marketing.xhs_length_hint(doc()) == ""


def test_paras_range_scales_with_length():
    """D-244：段数上下限按字数算，不再固定 3～5 段。"""
    assert marketing.paras_range(80) == (1, 6)  # 很短：一段也行
    assert marketing.paras_range(120)[0] == 2
    assert marketing.paras_range(200)[0] == 3
    assert marketing.paras_range(170) == (2, 6)  # 170 字最多 6 段
    assert marketing.paras_range(600)[1] >= 20  # 越长允许段数越多


def test_six_paragraphs_at_170_chars_is_ok():
    """实测失败的那条（MK-006）：170 字分 6 段是正常的，不该判违规。"""
    body = "\n".join(["我们店在汉阳澍社区东门对面，开了六年。热干面七元一碗。"] * 6)
    problems = marketing.xhs_check(doc(body=body))
    assert not [p for p in problems if "段（现在" in p]


def test_sparse_body_without_placeholder_is_flagged():
    body = "我们店在汉阳澍社区东门对面，新到一种雪糕。" * 8
    problems = marketing.xhs_check(doc(title="新到的雪糕", body=body), sparse=True)
    assert any("〔待补" in p for p in problems)


def test_missing_first_person_is_flagged():
    body = "东门对面的小店，每天早上六点开门，热干面七元一碗。" * 9
    problems = marketing.xhs_check(doc(body=body))
    assert any("我们店" in p for p in problems)


def test_too_few_tags_is_flagged():
    problems = marketing.xhs_check(doc(tags="#热干面 #汉阳"))
    assert any("话题" in p for p in problems)


def test_too_many_tags_is_flagged():
    problems = marketing.xhs_check(doc(tags="#a #b #c #d #e #f #g"))
    assert any("话题" in p for p in problems)


def test_platform_hype_words_are_flagged():
    body = "我们店在汉阳澍社区东门对面，这碗面绝了，闭眼入。" + "每天早上六点开门，热干面七元一碗。" * 7
    problems = marketing.xhs_check(doc(body=body))
    assert any("限流词" in p and "绝了" in p for p in problems)


def test_vague_price_without_placeholder_is_flagged():
    """实测模型会写「价格还没定」代替占位（MK-018），商户还是不知道该填什么。"""
    body = "我们店在汉阳澍社区东门对面，新到的雪糕价格还没定。" * 6
    problems = marketing.xhs_check(doc(title="新到的雪糕", body=body), sparse=True)
    assert any("还没定" in p for p in problems)


def test_shi_jian_is_not_a_banned_word():
    """「第一时间」不是绝对化用语，不能被「第一」误伤（MK-018 实测踩过）。"""
    assert marketing.check("第一时间告诉大家") == []
    assert "第一时间" in rules.ALLOWED


# ---- 话题补齐 ----


def test_ensure_tags_pads_to_minimum():
    body = "标题：早上六点开门的热干面\n我们店在东门对面。\n#热干面"
    out = marketing.ensure_tags(body, merchant(), [store()])
    tags = marketing.parse_xhs(out)[2]
    assert len(tags) == rules.XHS_TAGS[0]
    assert "热干面" in tags and "老街坊早餐铺" in tags


def test_ensure_tags_truncates_to_maximum():
    body = "标题：面\n我们店在东门对面。\n" + " ".join(f"#t{i}" for i in range(9))
    tags = marketing.parse_xhs(marketing.ensure_tags(body, merchant(), [store()]))[2]
    assert len(tags) == rules.XHS_TAGS[1]


def test_ensure_tags_drops_empty_and_duplicates():
    body = "标题：面\n我们店在东门对面。\n#热干面 #热干面 #"
    tags = marketing.parse_xhs(marketing.ensure_tags(body, merchant(), [store()]))[2]
    assert tags.count("热干面") == 1
    assert len(tags) == rules.XHS_TAGS[0]


def test_ensure_tags_keeps_body_lines():
    body = "标题：面\n我们店在东门对面。\n第二段。\n#热干面"
    out = marketing.ensure_tags(body, merchant(), [store()])
    assert "第二段。" in out and out.startswith("标题：面")


# ---- 接进自查 ----


def test_problems_of_includes_xhs_format_only_for_xhs():
    d = marketing.draft(doc(tags="#热干面 #汉阳"), "xhs")
    xhs = marketing.problems_of(d, merchant(), [store()], [product()], brief(), sparse=False)
    assert any("话题" in p for p in xhs)
    other = marketing.problems_of(d, merchant(), [store()], [product()], brief(channel="moments"), sparse=False)
    assert not any("话题" in p for p in other)
