"""AI 相册规则（docs/rules/album.md）：空间、上传、缩略图、分页、人物识别、场景标签。来源 D-101、D-116。"""

GB = 1024**3

# 空间与上传（A2-32、A2-35）
QUOTA_BYTES = 5 * GB  # 每户（一个住户组）的空间，原图和缩略图合计
QUOTA_WARN_PERCENT = 90  # 用到这么多就提醒
PHOTO_MAX_MB = 20  # 单张照片，和对象存储 album 桶一致
UPLOAD_BATCH_MAX = 50  # 一次最多选这么多张
PHOTO_TYPES = {"image/jpeg": "JPEG", "image/png": "PNG", "image/webp": "WebP"}

# 时间线（A2-32、A2-33）
THUMB_SHORT_SIDE = 400  # 缩略图短边像素
PAGE_SIZE = 60  # 时间线每次加载

# 人物识别（A3-31、A3-35）：户主同意后开启
FACE_CONSENT_VERSION = 1
FACE_CONSENT_ITEMS = (
    "识别全家照片里的人脸，把同一个人的照片归在一起",
    "人脸特征只存在社区服务器，不传给任何第三方",
    "家里不满 14 岁的孩子，由您作为监护人同意",
    "随时可以关闭，关闭后全家的人脸数据马上清空",
)
FACE_MANAGERS = {"owner": "业主", "tenant": "租户"}  # 住户组 → 台账关系是这个的才算户主（D-116）
FACE_ANALYZE_SIDE = 1280  # 识别用的照片长边
FACE_MIN_SCORE = 0.5  # 人脸置信度
FACE_MIN_PX = 40  # 人脸短边像素（在识别用的照片上）
FACE_SAME = 0.42  # 和人物最像的三张脸平均相似度不低于它就算同一个人
FACE_TOP = 3

# 人物命名（A3-32）
PERSON_NAME_MAX = 10

# 场景标签（A3-33）
SCENE_TAGS = ("旅行", "聚餐", "生日", "宠物", "风景", "合影", "孩子", "节日", "运动", "美食", "花草", "自拍")
TAGS_PER_PHOTO = 3
TAG_IMAGE_SIDE = 768  # 给看图模型的照片长边
