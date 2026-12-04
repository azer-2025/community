from rules_doc import RulesDoc

from app.rules import family_plan as rules


def test_family_plan_limits():
    assert dict(RulesDoc("family_plan").table("计划限制")) == {
        "标题": f"最多 {rules.TITLE_MAX} 字",
        "内容": f"最多 {rules.CONTENT_MAX} 字",
        "请求编号": f"最多 {rules.REQUEST_KEY_MAX} 字",
        "计划列表": f"最多 {rules.LIST_LIMIT} 条",
    }
