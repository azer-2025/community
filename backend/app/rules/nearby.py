"""附近商圈规则（docs/rules/nearby.md，D-118）：店铺分类、排序、到店买单、评价资格与上限、「大家说」。"""

from datetime import timedelta

# 店铺分类，顺序就是居民端分类图标的顺序
CATEGORIES = {
    "food": "美食",
    "market": "超市便利",
    "fresh": "生鲜",
    "laundry": "洗衣",
    "clean": "家政保洁",
    "repair": "维修",
    "hair": "理发",
    "pharmacy": "药店",
    "pet": "宠物",
}

SORTS = {
    "near": "离我近",
    "rating": "评分高",
    "cheap": "人均低",
}

# 到店买单：居民在店里付钱，金额自己输（和收银员核对），走平台支付
BILL_MIN_FEN = 1
BILL_MAX_FEN = 500000  # 5000 元

# 买单单状态
ORDER_STATUS = {
    "unpaid": "待支付",
    "paid": "已支付",
    "closed": "已取消",
}

# 评价：在这家店付过款才能评，一笔买单评一次，付款后 30 天内评
REVIEW_NEED_PAID = True
REVIEW_WITHIN = timedelta(days=30)
RATING_MIN, RATING_MAX = 1, 5
REVIEW_MAX = 500
REVIEW_IMAGES_MAX = 9
PHOTO_MAX_MB = 15

# 「大家说」：评价够这么多条才让 AI 总结
SUMMARY_MIN_REVIEWS = 3
SUMMARY_POINTS_MAX = 4
