"""投诉建议规则。"""

KINDS = {"complaint": "投诉", "suggestion": "建议"}
CATEGORIES = {
    "service": "服务态度",
    "repair": "维修问题",
    "cleaning": "环境卫生",
    "parking": "停车管理",
    "security": "安全秩序",
    "neighbor": "邻里关系",
    "other": "其他",
}
STATUSES = {
    "submitted": "已提交",
    "processing": "处理中",
    "replied": "已回复",
    "closed": "已完成",
}
TRANSITIONS = {
    "submitted": ("processing", "replied", "closed"),
    "processing": ("replied", "closed"),
    "replied": ("closed",),
    "closed": (),
}
TITLE_MAX = 80
CONTENT_MAX = 2_000
REPLY_MAX = 2_000
REQUEST_KEY_MAX = 48
