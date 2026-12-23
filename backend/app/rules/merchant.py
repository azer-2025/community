"""商户规则（docs/rules/merchant.md）：角色、商户状态、后台审核操作、经营类别、统一社会信用代码、通知。"""

ROLES = {"owner": "店长", "clerk": "店员"}

# 状态 → (名称, 店长店员能否登录, 能否正常使用)
STATUS = {
    "pending": ("待审核", True, False),
    "approved": ("已通过", True, True),
    "rejected": ("已驳回", True, False),
    "disabled": ("已停用", False, False),
}

# 后台审核操作 → (名称, 哪些状态下能做, 做完是什么状态, 要不要填原因)
REVIEW = {
    "approve": ("通过", ("pending",), "approved", False),
    "reject": ("驳回", ("pending",), "rejected", True),
    "disable": ("停用", ("approved",), "disabled", True),
    "enable": ("恢复", ("disabled",), "approved", False),
}
REASON_MAX = 200  # 驳回、停用原因的字数
NEEDS_LICENSE = ("approve",)  # 这些审核操作要商户先上传营业执照照片（D-228）

CATEGORIES = ("餐饮", "便利店", "生鲜", "烘焙", "理发美容", "洗衣", "其他")

# 统一社会信用代码（GB 32100-2015）：18 位，不用 I、O、Z、S、V，最后一位是校验码
CREDIT_CODE_CHARS = "0123456789ABCDEFGHJKLMNPQRTUWXY"
CREDIT_CODE_WEIGHTS = (1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28)


def credit_check_char(first17: str) -> str:
    total = sum(CREDIT_CODE_CHARS.index(c) * w for c, w in zip(first17, CREDIT_CODE_WEIGHTS, strict=True))
    return CREDIT_CODE_CHARS[(31 - total % 31) % 31]


def credit_code_ok(code: str) -> bool:
    return len(code) == 18 and all(c in CREDIT_CODE_CHARS for c in code) and code[17] == credit_check_char(code[:17])


# 门店与店员（docs/rules/merchant.md「门店与店员」，D-218）
CLERKS_MAX = 20  # 一个商户最多几个店员账号（停用的不算）
NAME_MAX = 20  # 店员名字字数

# 操作日志（docs/rules/merchant.md「操作日志」，D-221）：动作 → (名称, 分组)
LOG_ACTIONS = {
    "order_accept": ("接单", "订单"),
    "order_ready": ("备好了", "订单"),
    "order_done": ("完成订单", "订单"),
    "order_cancel": ("取消订单", "订单"),
    "booking_cancel": ("取消预约", "订单"),
    "product_add": ("加商品", "商品与券"),
    "product_edit": ("改商品", "商品与券"),
    "coupon_add": ("发券", "商品与券"),
    "coupon_stop": ("停发券", "商品与券"),
    "sales_import": ("导入销售数据", "经营数据"),
    "sales_manual": ("手工录销售", "经营数据"),
    "staff_add": ("加店员", "门店与店员"),
    "staff_edit": ("改店员", "门店与店员"),
    "store_edit": ("改门店", "门店与店员"),
    "booking_setting": ("改预约排号设置", "门店与店员"),
    "review_reply": ("回复评价", "内容与社区"),
    "notice_send": ("发店内通知", "内容与社区"),
    "content_confirm": ("确认营销内容", "内容与社区"),
    "content_publish": ("发布营销内容", "内容与社区"),
    "content_withdraw": ("下架营销内容", "内容与社区"),
    "content_push": ("推送营销内容", "内容与社区"),
    "post_add": ("发社区动态", "内容与社区"),
    "post_delete": ("删社区动态", "内容与社区"),
    "post_reply": ("社区里回复", "内容与社区"),
    "reply_delete": ("删社区回复", "内容与社区"),
    # 商家活动（docs/rules/shop_activity.md）：拟稿、发布、取消
    "activity_add": ("加活动", "内容与社区"),
    "activity_edit": ("改活动", "内容与社区"),
    "activity_publish": ("发布活动", "内容与社区"),
    "activity_cancel": ("取消活动", "内容与社区"),
    # 钱（D-235）：线上收款的开关、佣金、结算周期、确认结算
    "pay_mode": ("改收银方式", "钱"),
    "commission_edit": ("改佣金", "钱"),
    "settle_cycle": ("改结算周期", "钱"),
    "settle_confirm": ("确认结算单", "钱"),
}
LOG_GROUPS = ("订单", "钱", "商品与券", "经营数据", "门店与店员", "内容与社区")  # 页面上按这个顺序筛
LOG_DAYS = 90  # 页面上看最近几天的

# 通知（「通知」）：通知 → (名称, 怎么告诉, 谁会收到)
NOTIFY = {
    "orders": ("新订单", "商户端响铃、震动", "店长、店员"),
    "reviews": ("差评", "短信", "店长、这家门店的店员"),
    "report": ("经营日报", "短信", "店长"),
    "review": ("审核结果", "短信", "店长"),
}
