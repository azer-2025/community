"""居民绑定房屋规则（docs/rules/resident.md，D-128）：台账核对的次数限制、物业电话、没绑定时的提示。"""

from datetime import timedelta

# 台账核对（A3-14）：按手机号计数，最近 BIND_FAIL_WINDOW 内没通过满 BIND_FAIL_MAX 次就先不让试
BIND_FAIL_MAX = 5
BIND_FAIL_WINDOW = timedelta(hours=1)
PROPERTY_PHONE = "027-8866 1234"  # 对不上时给居民的物业电话（待物业确认）

# 没绑定时（A3-19）
NOT_BOUND_CODE = "not_bound"
NOT_BOUND_TEXT = "您还没有绑定房屋，在居民端「我的」里点「绑定房屋」，填姓名、手机号、选好房号，和物业登记的对上就能用"
BIND_PATH = "/s/bind/"
