"""法律咨询规则（docs/rules/legal.md，D-134）：场景、初步意见、文书起草、转人工律师（社区律师服务时间）。"""

SCENES = {
    "rent": "租房",
    "labor": "劳动",
    "contract": "合同",
    "debt": "借贷",
    "neighbor": "邻里",
    "family": "婚姻家事",
    "consumer": "消费维权",
}
DISCLAIMER = "仅供参考，复杂事项请咨询律师"
QUESTION_MAX = 500
HISTORY_TURNS = 10

# 说到人身安全的，先提示报警、再建议找律师
URGENT_WORDS = ("家暴", "打我", "被打", "威胁", "人身安全", "跟踪", "限制人身自由", "非法拘禁")
URGENT_PHONE = "110"

# 文书模板：(字段, 名称)
TEMPLATES = {
    "iou": (
        "借条",
        (
            ("lender", "出借人"),
            ("borrower", "借款人"),
            ("amount", "借款金额（元）"),
            ("repay_date", "还款日期"),
            ("interest", "利息约定"),
        ),
    ),
    "rent_end": (
        "租房合同解除通知",
        (
            ("landlord", "房东"),
            ("tenant", "租客"),
            ("address", "房屋地址"),
            ("end_date", "解除日期"),
            ("reason", "解除原因"),
        ),
    ),
    "labor_arb": (
        "劳动仲裁申请书",
        (("applicant", "申请人"), ("employer", "用人单位"), ("claims", "仲裁请求"), ("facts", "事实与理由")),
    ),
    "dunning": (
        "催款函",
        (
            ("creditor", "催款人"),
            ("debtor", "欠款人"),
            ("amount", "欠款金额（元）"),
            ("reason", "欠款原因"),
            ("deadline", "最晚付款日期"),
        ),
    ),
}
FIELD_MAX = 300  # 每一格最多几个字

# 转人工律师：社区律师每周两个下午坐班
LAWYER_WEEKDAYS = (1, 3)  # 周二、周四（Python weekday，周一是 0）
LAWYER_SLOTS = ("14:00-15:00", "15:00-16:00", "16:00-17:00")
LAWYER_PLACE = "社区服务中心二楼法律服务室"
BOOK_DAYS = 14  # 能约今天往后多少天
BOOKING_STATUS = {"booked": "已预约", "cancelled": "已取消", "done": "已咨询"}
