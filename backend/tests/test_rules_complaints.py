from rules_doc import RulesDoc

from app.rules import complaints as rules

DOC = RulesDoc("complaints")


def test_complaint_fields():
    assert dict(DOC.table("提交和回复")) == {
        "类型": "、".join(rules.KINDS.values()),
        "类别": "、".join(rules.CATEGORIES.values()),
        "标题": f"最多 {rules.TITLE_MAX} 字",
        "内容": f"最多 {rules.CONTENT_MAX} 字",
        "回复": f"最多 {rules.REPLY_MAX} 字",
        "请求编号": f"最多 {rules.REQUEST_KEY_MAX} 字",
    }


def test_complaint_transitions():
    assert dict(DOC.table("状态流转")) == {
        rules.STATUSES[status]: "、".join(rules.STATUSES[target] for target in targets) or "无"
        for status, targets in rules.TRANSITIONS.items()
    }
