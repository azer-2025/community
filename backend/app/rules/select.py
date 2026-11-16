"""社区优选规则（docs/rules/select.md，D-146）：每日优选截单与自提、节日礼盒、拼团接龙、订单状态与取消。"""

# 每日优选：社区团购，今天下单明天到社区自提点取
CATEGORIES = {
    "veg": "蔬菜",
    "fruit": "水果",
    "meat": "肉禽",
    "egg_milk": "蛋奶",
    "grain_oil": "粮油",
}
CUTOFF_HOUR = 22  # 北京时间每天 22:00 截单；过了截单时间下的单算下一批
PICKUP_POINT = "东门社区服务站（快递柜旁）"
PICKUP_HOURS = "16:00～20:00"  # 截单第二天这个时间段到自提点取
QTY_MAX = 10  # 一样东西一单最多订几份

# 节日礼盒：按节日分，预订截止前能订能取消，到日子自提或送货上门
FESTIVALS = {"newyear": "元旦", "spring": "春节", "lantern": "元宵", "dragon": "端午", "moon": "中秋"}
WAYS = {"pickup": "到自提点取", "delivery": "送货上门"}
DELIVERY_NOTE = "小区内免费送到家门口"

# 订单：已预订 → 已到站可取 → 已取；截单前可以取消
ORDER_STATUSES = {"booked": "已预订", "arrived": "已到站可取", "picked": "已取", "cancelled": "已取消"}
CANCELLABLE = ("booked",)  # 只有「已预订」且没过截单时间的能取消

# 线上不收钱：取货时付
PAY = "到自提点取货时付款，社区代收"

# 拼团接龙：邻居发起，按接龙人数成团
GROUP_TITLE_MAX = 30
GROUP_INTRO_MAX = 200
GROUP_TARGET_MIN = 2
GROUP_TARGET_MAX = 100
GROUP_PRICE_MAX_YUAN = 2000
GROUP_DAYS_MAX = 7  # 截止时间最远 7 天后
GROUP_HOURS_MIN = 1  # 截止时间最近 1 小时后
JOIN_QTY_MAX = 20
GROUP_STATUSES = {
    "open": "接龙中",
    "formed": "已成团",
    "failed": "未成团",
}
# 接龙人数到了成团人数就「已成团」，截止前还能接着接；截止时没到人数就「未成团」，不发货
