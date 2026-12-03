"""积分规则（D-248）：状态、批次来源、收费动作与单价。

改这里必须同时改 `docs/rules/credit.md`，`tests/test_rules_credit.py` 会比对两边。
规格依据：`docs/issues/B-credits-spec-for-A.md`（v3，A 在 #235 定的口径）。
"""

# 预扣状态：动作开始冻结 → 成功确认 / 失败或超时释放
HOLD_STATUS = ("pending", "confirmed", "released")

# 批次来源（谁发的积分）
BATCH_KINDS = ("grant_month", "grant_promo", "adjust")

# 流水种类
LEDGER_KINDS = ("grant_month", "grant_promo", "consume", "refund", "expire", "adjust")

# 收费动作 → 积分（v3 第三节）。1 积分 = 0.01 元，仅内部核算
PRICES = {
    "ai_chat": 5,  # AI 店长 1 句
    "ai_marketing": 8,  # 营销文案 3 稿
    "ai_marketing_single": 3,  # 营销文案 1 稿（单稿不叠加对话费）
    "ai_marketing_revise": 2,  # 营销改稿
    "ai_review_reply": 2,  # 评价回复草稿
    "ai_notice": 2,  # 店内通知草稿
    "ai_image": 30,  # AI 配图 1 张（成功交付；自动重试不追加）
    "ai_vision": 2,  # 拍商品识图
    "ai_asr": 2,  # 语音 1 分钟
}

HOLD_TIMEOUT_MINUTES = 10  # 预扣挂这么久没确认就自动释放
GRANT_DAY = 1  # 每月几号发月赠
GRANT_AT = "00:10"  # 发放时间（北京时间）
EXPIRE_AT = "00:20"  # 每天清过期积分的时间（北京时间）
MONTH_GRANT = 500  # 月赠积分（A 第 2 条：统一 500，店员共用）
