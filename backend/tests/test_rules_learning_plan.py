from rules_doc import RulesDoc

from app.rules import learning_plan as rules


def test_learning_plan_limits():
    assert dict(RulesDoc("learning_plan").table("规划限制")) == {
        "标题": f"最多 {rules.TITLE_MAX} 字",
        "学习目标": f"最多 {rules.GOAL_MAX} 字",
        "正文": f"最多 {rules.CONTENT_MAX} 字",
        "每日可用时间": f"{rules.DAILY_MINUTES_MIN}～{rules.DAILY_MINUTES_MAX} 分钟",
    }
