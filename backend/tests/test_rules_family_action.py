from rules_doc import RulesDoc

from app.rules import family_action as rules


def test_family_action_rules():
    doc = RulesDoc("family_action")
    assert [int(row[1]) for row in doc.table("范围")] == [
        rules.PEOPLE_MAX,
        rules.TASKS_MAX,
        rules.DISHES_MAX,
        rules.ITEMS_MAX,
        rules.EVENTS_SHOWN,
        rules.AI_BURST,
        rules.AI_TIMEOUT,
    ]
    assert dict(doc.table("行动单状态")) == rules.PLANS
    assert dict(doc.table("分工状态")) == rules.TASKS
    assert {row[0]: tuple(row[1].split(",")) for row in doc.table("成员回执")} == rules.REPLIES
