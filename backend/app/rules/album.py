"""AI 相册规则（docs/rules/album.md）：空间、上传、缩略图、分页。来源 D-101。"""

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
