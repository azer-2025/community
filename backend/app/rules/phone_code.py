"""手机号验证码规则（docs/rules/phone_code.md）：用途、有效期、重发间隔、每天次数、输错次数。

企业端登录（A2-39）先用；居民绑定（A3，D-128）、商户端登录（D-201）按用途加进 PURPOSES。
"""

PURPOSES = {
    "enterprise_login": "企业端登录",
    "kids_exit": "退出儿童模式",  # 发给开启儿童模式的家长（B2-52，D-207）
    "kids_settings": "儿童模式家长设置",  # 家长改时长、时段、当天加时（B4-45，D-232）
    "merchant_login": "商户端登录",  # 已入驻的店长、店员（B2-33，D-201）
    "merchant_apply": "商户申请入驻",  # 还没入驻的手机号，申请后成为店长（B2-33）
    "resident_login": "居民登录",
    "resident_bind": "居民绑定房屋",  # 居民端首次绑定房屋（A3-10～A3-14，D-128）
    "vault_box_reset": "家庭证件箱重置",
}
RESIDENT_SMS_PURPOSES = frozenset({"resident_bind", "resident_login", "vault_box_reset"})
RESIDENT_SMS_CODE_PARAM = "code"

CODE_DIGITS = 6
VALID_MINUTES = 5  # 发出后多久内有效
RESEND_SECONDS = 60  # 同一手机号、同一用途两次发送至少隔这么久
DAILY_MAX = 10  # 同一手机号、同一用途每天（北京时间）最多发几次
WRONG_MAX = 5  # 一个验证码最多输错几次，到了就作废
