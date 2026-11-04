"""docs/rules/ai_label.md 与 app/rules/ai_label.py 必须一致；改规则两边同一个 PR 一起改。"""

import re

from rules_doc import RulesDoc, duration

from app.rules import ai_label as rules

DOC = RulesDoc("ai_label")
CORNERS = {"右下角": "bottom-right", "右上角": "top-right", "左下角": "bottom-left", "左上角": "top-left"}


def _found(pattern: str, text: str) -> tuple[str, ...]:
    match = re.search(pattern, text)
    assert match, f"{DOC.name} 里找不到：{pattern}"
    return match.groups()


def test_label_text():
    text = DOC.section("标识文字")
    (label,) = _found(r"图片、视频上的标识文字：「([^」]+)」", text)
    (footer,) = _found(r"文字内容在末尾另起一行：「([^」]+)」", text)
    assert (label, footer) == (rules.LABEL_TEXT, rules.TEXT_FOOTER)
    # GB 45438：要有「人工智能」或「AI」，并有「生成」或「合成」
    for words in (label, footer):
        assert re.search(r"人工智能|AI", words) and re.search(r"生成|合成", words), words


def test_corner():
    corners = {CORNERS[m] for row in DOC.table("各类内容怎么标") for m in re.findall("|".join(CORNERS), row[2])}
    assert corners == {rules.LABEL_CORNER}


def test_size_and_video_duration():
    text = DOC.section("各类内容怎么标")
    ratio, shown = _found(r"不低于画面短边的 (\d+)%，视频里显示不少于 (\d+\s*秒)", text)
    assert int(ratio) / 100 == rules.MIN_HEIGHT_RATIO
    assert duration(shown) == rules.VIDEO_MIN_DURATION
