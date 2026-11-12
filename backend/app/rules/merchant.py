"""商户规则（docs/rules/merchant.md）：角色、商户状态、后台审核操作、经营类别、统一社会信用代码。"""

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
