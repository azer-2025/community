"""快递驿站规则（docs/rules/parcels.md）：包裹状态、入库方式、快递公司、录入格式。"""

STATUS = {"exception": "异常件", "waiting": "待取", "picked": "已取", "returned": "已退回"}
WAITING = "waiting"

SOURCES = {"manual": "驿站员入库", "import": "导入"}

CARRIERS = ("中通", "圆通", "韵达", "申通", "极兔", "顺丰", "京东", "邮政", "德邦", "其他")
# 运单号开头 → 快递公司：入库时自动带出，驿站员可以改；只收字母开头的，纯数字的单号各家会撞
CARRIER_PREFIX = {"YT": "圆通", "JT": "极兔", "SF": "顺丰", "JD": "京东", "DPK": "德邦"}

TRACKING_NO_MIN = 8
TRACKING_NO_MAX = 30
PHONE_TAIL_DIGITS = 4
PICKUP_CODE_MAX = 20
