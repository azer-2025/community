"""AI 生成内容标识规则：标识文字、位置、大小（docs/rules/ai_label.md）。

图片水印与文件元数据由 backend/app/ai/ 统一加（A2-63），从这里取标识文字和大小。
"""

from datetime import timedelta

LABEL_TEXT = "AI 生成"
# 文字内容（营销文案、短视频脚本）末尾另起一行
TEXT_FOOTER = "（内容由 AI 生成）"
# 图片、视频上的标识位置
LABEL_CORNER = "bottom-right"
# 标识文字高度不低于画面短边的比例（GB 45438）
MIN_HEIGHT_RATIO = 0.05
# 视频里标识显示的最短时长（GB 45438）
VIDEO_MIN_DURATION = timedelta(seconds=2)
