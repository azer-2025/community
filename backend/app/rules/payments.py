"""支付规则（docs/rules/payments.md）：支付单状态、付款期限、支付渠道、业务类型。"""

from datetime import timedelta

# 支付单状态：编号存进 pay_order.status → 名字
STATUS = {
    "unpaid": "待支付",
    "paid": "已支付",
    "closed": "已关闭",
    "review": "付款待核对",
    "refunded": "已全额退款",
}

PAY_WITHIN = timedelta(minutes=30)  # 下单后这么久还没付，支付单关闭

# 支付渠道：编号存进 pay_order.channel → 名字
CHANNELS = {
    "mock": "模拟支付",
    "wechat": "微信支付",
}

# 业务类型：编号存进 pay_order.biz → 名字
BIZ = {
    "print": "AI 绘画冲印",
    "nearby": "附近店铺买单",
    "album_fix": "AI 相册修复",
    "life": "生活服务",
    "bills": "物业缴费",
    "shop": "周边好店订单",
    "resident_points": "居民积分与会员",
    "community_item": "社区闲置订单",
    "community_talent": "邻居达人预约",
}
