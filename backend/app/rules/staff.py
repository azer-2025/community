"""后台账号规则（docs/rules/staff.md）：角色、密码规则、登录锁定。"""

from datetime import timedelta

ROLES = {
    "admin": "平台管理员",
    "manager": "物业管家",
    "supervisor": "维修主管",
    "duty": "值班员",
    "cs": "物业客服",
    "grid": "网格员",
    "station": "驿站员",
    "printer": "冲印商",
    "clinic": "卫生服务中心",
    "finance": "物业财务",  # 物业缴费：导入账单、对账、开票（D-107）
}

# 密码规则（B2-10）
PASSWORD_MIN_LENGTH = 8
PASSWORD_MAX_LENGTH = 64

# 登录锁定（B2-11）：连续输错这么多次就锁定，锁定期间密码对了也不能登录
LOGIN_MAX_FAILURES = 5
LOGIN_LOCK = timedelta(minutes=10)
