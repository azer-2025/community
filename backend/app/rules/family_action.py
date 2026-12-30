"""仅本机的家庭行动单规则，见 docs/rules/family_action.md。"""

PEOPLE_MAX = 30
TASKS_MAX = 12
DISHES_MAX = 30
ITEMS_MAX = 100
EVENTS_SHOWN = 50
AI_BURST = 6
AI_TIMEOUT = 25
PLANS = {"active": "进行中", "ready": "待发起人确认", "closed": "已办成", "cancelled": "已取消"}
TASKS = {"pending": "待接单", "accepted": "已接单", "declined": "待调整", "done": "已完成"}
REPLIES = {
    "accept": ("pending",),
    "decline": ("pending", "accepted"),
    "reschedule": ("pending", "accepted"),
    "done": ("accepted",),
    "undone": ("done",),
}
