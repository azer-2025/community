"""房屋与居民规则（docs/rules/houses.md）：住户关系、房屋居民导入的限制。"""

# 住户和房屋的关系；房屋登记的第一位居民默认是业主
RELATIONS = ("业主", "家属", "租户")

# 房屋居民导入（B2-12～B2-15）
IMPORT_MAX_ROWS = 5000
IMPORT_MAX_MB = 5
AREA_MAX = 1000  # ㎡，超过的多半是填错了列
