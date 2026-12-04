from rules_doc import RulesDoc

from app.rules import ai_conversation as rules


def test_conversation_limits():
    assert dict(RulesDoc("ai_conversation").table("会话限制")) == {
        "标题": f"最多 {rules.TITLE_MAX} 字",
        "单条提问": f"最多 {rules.MESSAGE_MAX} 字",
        "模型上下文": f"最近 {rules.HISTORY_MESSAGES} 条历史消息",
        "会话列表": f"最多 {rules.LIST_LIMIT} 条",
        "默认标题": rules.DEFAULT_TITLE,
    }
