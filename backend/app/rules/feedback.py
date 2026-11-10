"""居民意见反馈规则（docs/rules/feedback.md，D-115）：分类、入口、字数上限。

分类代码和运营端反馈标签（operator/backend/app/rules.py 的 FEEDBACK_TAGS）一一对应。
"""

# 居民端显示 → 代码
TAGS = {"答非所问": "off_topic", "信息过时": "outdated", "功能缺失": "missing", "其他": "other"}
# 入口 → 代码
ENTRIES = {"对话里点「回答不对」": "chat", "设置页「反馈问题」": "settings"}
CONTENT_MAX = 500
CONTEXT_MAX = 2000  # 对话里提的：问题、回答各自最多这么多字
