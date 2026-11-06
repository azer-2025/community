"""AI 绘画规则（docs/rules/drawing.md）：免费次数、各类作品扣几次、照片大小与保存期、生成状态、贺卡祝福语。"""

MONTHLY_FREE = 10  # 每户每月免费次数，按北京时间自然月

# 作品类型 → (名字, 扣几次)；类型编号存进作品表 drawing_work.kind
KINDS = {
    "avatar": ("卡通头像", 1),
    "card": ("节日贺卡", 1),
    "animate": ("画作变动画", 2),
}

PHOTO_MAX_MB = 10
PHOTO_KEEP_DAYS = 30
WORK_KEEP_DAYS = 365

# 生成状态：编号存进作品表 drawing_work.status → 给居民看的名字
STATUS = {
    "queued": "排队中",
    "running": "生成中",
    "done": "完成",
    "failed": "失败",
}

GREETING_MAX = 40  # 贺卡祝福语字数


def cost_of(kind: str) -> int:
    return KINDS[kind][1]
