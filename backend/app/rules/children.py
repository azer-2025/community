"""儿童模式规则：能用的服务、使用时长、数据保存（docs/rules/children.md）。"""

from datetime import time, timedelta

# 儿童模式下能用的服务：居民端 services/<目录名>/
KIDS_SERVICES = ["study"]

DAILY_LIMIT_DEFAULT = timedelta(hours=1)
DAILY_LIMIT_MIN = timedelta(minutes=20)
DAILY_LIMIT_MAX = timedelta(hours=2)
REST_REMIND_AFTER = timedelta(minutes=30)
# 夜间不能用的时段，北京时间
QUIET_START = time(22, 0)
QUIET_END = time(6, 0)

PHOTO_KEEP = timedelta(days=7)
