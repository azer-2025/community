"""商家活动规则（docs/rules/shop_activity.md）：参与方式、状态、页面上的阶段和字段上限。"""

# 参与方式 → 名称（每场活动只选一个主操作）
EVENT_JOIN_MODES = {
    "signup": "报名",
    "booking": "预约",
    "coupon": "领券",
}

# 库里存的状态 → 名称
EVENT_STATUS = {
    "draft": "草稿",
    "published": "已发布",
    "cancelled": "已取消",
}

# 已发布的活动按时间算出来的阶段 → 名称
EVENT_PHASES = {
    "scheduled": "未开始",
    "live": "进行中",
    "ended": "已结束",
}

TITLE_MAX = 60  # 活动主题字数
BODY_MAX = 1000  # 活动说明字数
PLACE_MAX = 120  # 活动地址字数
CANCEL_RULE_MAX = 200  # 取消规则字数
CAPACITY_MIN = 1  # 名额至少 1 个
CAPACITY_MAX = 500  # 名额最多 500 个
FEE_MAX_FEN = 1_000_000  # 费用最多 10000 元
REASON_MAX = 200  # 取消原因字数
