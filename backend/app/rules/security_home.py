"""家庭安防规则（docs/rules/security_home.md，D-104、D-137）：设备类型、事件类型与级别、撤防时推不推、建工单、截图保存期。"""

from datetime import timedelta

# 设备类型：编号存进 security_device.kind → 名字
DEVICE_TYPES = {
    "camera": "门口摄像头",
    "gas": "燃气报警器",
    "smoke": "烟感报警器",
    "door": "门磁",
}
DEVICES_MAX = 20  # 一户最多绑几个设备

LEVELS = {"info": "提示", "warn": "注意", "danger": "紧急"}

# 事件类型：编号 → (名字, 哪种设备报的, 默认级别, 撤防时推不推, 紧急时建哪类物业工单（rules/tickets.py 的 CATEGORIES），不建为空)
EVENT_TYPES = {
    "stranger": ("陌生人徘徊", "camera", "warn", False, ""),
    "throw": ("高空抛物", "camera", "warn", True, ""),
    "gas_leak": ("燃气泄漏", "gas", "danger", True, "燃气"),
    "smoke": ("烟雾报警", "smoke", "danger", True, "其他"),
    "door_open": ("门被打开", "door", "warn", False, ""),
}
TICKET_LEVEL = "danger"  # 这个级别才建物业工单
TICKET_URGENCY = "critical"  # 建特急工单（rules/tickets.py 的 URGENCY）
TICKET_DEDUP = timedelta(minutes=30)  # 同一设备这么久内建过、没办完的不重复建

EVENT_STATUS = {"new": "待处理", "handled": "已处理", "false_alarm": "误报"}

SNAPSHOT_KEEP = timedelta(days=30)  # 截图保存期，过了每天定时删
PURGE_AT = "03:40"  # 北京时间每天几点清过期截图
