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

# 真发通道（A3-25、A3-28）：一个渠道用哪个服务商；空 = 这个渠道没通道，只记录不发出
PROVIDERS = {
    "aliyun": "阿里云短信（短信、语音外呼共用一组 AccessKey）",
    "wechat": "微信公众平台（模板消息）",
}

# 发出去之前的内容限制：超了先截断再发，不让服务商因为超长直接拒
SMS_MAX_CHARS = 350  # 阿里云单条最多 500 字，留余量
SMS_SEGMENT_CHARS = 70  # 超过 70 字按 67 字一条拼长短信，费用按条数算
VOICE_MAX_CHARS = 200  # 语音模板变量太长会念很久，外呼按分钟计费
WECHAT_MAX_CHARS = 200  # 模板消息正文只放一句话，详情让居民点进链接看

