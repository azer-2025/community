"""docs/rules/marketing.md 与 app/rules/marketing.py 必须一致；改规则两边同一个 PR 一起改。"""

from rules_doc import RulesDoc

from app.rules import marketing as rules

DOC = RulesDoc("marketing")


def test_channels_and_status():
    assert {row[0]: row[1] for row in DOC.table("渠道")} == rules.CHANNELS
    assert {row[0]: row[1] for row in DOC.table("状态")} == rules.STATUS


def test_generate():
    table = {row[0]: row[1] for row in DOC.table("生成")}
    assert tuple(table["风格"].split("、")) == rules.TONES
    assert int(table["一次出几稿"]) == rules.DRAFTS_PER_RUN
    assert int(table["「这次推」「卖点」字数"]) == rules.BRIEF_MAX


def test_banned():
    assert {row[0]: tuple(row[1].split("、")) for row in DOC.table("违禁词")} == rules.BANNED
    assert tuple(row[0] for row in DOC.table("不算违禁的说法")) == rules.ALLOWED


def test_actions():
    names = {v: k for k, v in rules.STATUS.items()}
    table = {
        act: (label, tuple(names[s] for s in froms.split("、")), names[to])
        for act, label, froms, to in DOC.table("商户操作")
    }
    assert table == rules.ACTIONS
    text = DOC.section("商户操作")
    export = "、".join(rules.STATUS[s] for s in rules.EXPORT_FROM)
    assert f"只有{export}的能" in text
    assert rules.PLACEHOLDER in text
    assert "只看得到" + "、".join(rules.STATUS[s] for s in rules.SHOW_FROM) + "的内容" in text


def test_formats():
    text = DOC.section("小红书笔记和抖音脚本")
    assert f"标题不超过 {rules.XHS_TITLE_MAX} 字，标签 {rules.XHS_TAGS[0]}～{rules.XHS_TAGS[1]} 个" in text
    assert f"{rules.VIDEO_SHOTS[0]}～{rules.VIDEO_SHOTS[1]} 个镜头" in text
    assert f"总时长 {rules.VIDEO_SECONDS[0]}～{rules.VIDEO_SECONDS[1]} 秒" in text
    assert f"最多配 {rules.IMAGES_MAX} 张图" in text


def test_push_and_events():
    text = DOC.section("社区推送")
    assert f"每户每周（周一到周日）最多收 {rules.PUSH_PER_WEEK} 条" in text
    assert {row[0]: row[1] for row in DOC.table("效果统计")} == rules.EVENTS
