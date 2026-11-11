"""消息通知规则（docs/rules/notify.md，A3-24～A3-26）：渠道、发送结果、每条费用。

各功能发通知一律调 services/notify.send，不自己写发送逻辑。
"""

CHANNELS = {
    "app": "站内信",  # 居民端「消息」里能看到，不花钱
    "sms": "短信",
    "voice": "语音外呼",
    "wechat": "公众号模板消息",
}

RESULTS = {
    "sent": "已发出",
    "logged": "只记录没发出",  # 测试环境，或渠道还没开通
    "failed": "发送失败",
}

# 每条费用（分），用于计量核对；站内信、模板消息不花钱
COST_FEN = {"app": 0, "sms": 5, "voice": 15, "wechat": 0}

# 收件人类型
TARGETS = {
    "resident": "居民",
    "staff": "后台员工",
    "phone": "手机号",  # 不是居民或员工（如服务商、医生），只有手机号
}
