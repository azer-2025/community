"""生活助手规则（docs/rules/life.md）：服务目录（大类、项目、计价方式）、服务商状态和怎么变、上架条件。

服务目录来自 docs/life.md 第 2 节；取消退款、结算这些规则 W4 再加（B4-34）。
"""

# 计价方式 → 单位
PRICING = {"按小时": "元 / 小时", "按面积": "元 / ㎡", "按件": "元 / 件", "按次": "元 / 次"}

# 服务大类 → (服务项目, 计价方式)
CATALOG = {
    "保洁": (
        ("日常保洁", "按小时"),
        ("深度保洁", "按面积"),
        ("开荒保洁", "按面积"),
        ("油烟机清洗", "按件"),
        ("空调清洗", "按件"),
        ("冰箱、洗衣机清洗", "按件"),
    ),
    "家电维修": (("家电维修上门检测", "按次"),),
    "搬家": (("小型搬家", "按次"), ("单件搬运", "按件")),
    "洗衣": (("衣物干洗、水洗", "按件"), ("鞋类清洗", "按件"), ("窗帘、地毯清洗", "按面积")),
}
ITEMS = {item: (category, pricing) for category, items in CATALOG.items() for item, pricing in items}

# 服务商状态 → (居民端能不能看到、下单, 能改成的状态)
STATUS = {
    "待审核": (False, ("合作中",)),
    "合作中": (True, ("暂停", "终止")),
    "暂停": (False, ("合作中", "终止")),
    "终止": (False, ()),
}
LISTED = "合作中"

# 上架（审核通过、恢复合作）前要登记至少 1 名服务人员的大类
NEEDS_WORKER = ("保洁", "家电维修")
SHORT_NAME_MAX = 8
CODE_PREFIX = "P"  # 服务商编号 P001

# ---- 居民下单、付款、进度通知（D-230）。订单状态、时段、取消退款、分润的取值在运营端 operator/backend/app/rules.py，
# docs/rules/life.md 照抄那边，tests/test_rules_life.py 直接读运营端的 rules.py 比对，中台不另存一份 ----

PAY_BIZ = "life"  # 中台支付单的业务类型（rules/payments.py 的 BIZ）
SYNC_MINUTES = 1  # 定时任务 life.sync 每隔几分钟去运营端同步一次还没结束的单（状态、应退金额）
# 运营端订单状态变成这些时，给居民发一条站内信：(标题, 正文模板)；{service}、{provider} 换成服务和服务商简称
NOTICES = {
    "accepted": ("服务商接单了", "{provider} 接了你的「{service}」，会按约定时间上门"),
    "serving": ("师傅上门了", "{provider} 的师傅已经到了，开始「{service}」"),
    "finished": ("服务做完了，请验收", "「{service}」做完了，看看满不满意；48 小时不验收自动通过"),
    "cancelled": ("订单已取消", "「{service}」已取消：{reason}"),
}
REFUND_NOTICE = ("退款到账", "「{service}」退款 ¥{yuan} 已原路退回")
