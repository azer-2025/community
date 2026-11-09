"""企业知识库规则（docs/rules/enterprise_kb.md）：文档上传、可见范围、解析（A2-42～A2-44）。来源 docs/services.md、D-106。"""

from ..storage.kinds import DOCX, XLSX

# 文档上传（A2-43）
# 格式按扩展名认（浏览器报的类型不可靠：xlsx 常报成 application/octet-stream），值是存储里的类型和中文名
FILE_TYPES = {
    ".pdf": ("application/pdf", "PDF"),
    ".docx": (DOCX, "Word（docx）"),
    ".xlsx": (XLSX, "Excel（xlsx）"),
    ".txt": ("text/plain", "文本（txt）"),
}
FILE_MAX_MB = 50  # 单个文件，和 enterprise_kb 桶一致
TITLE_MAX = 100  # 文档标题，不填用文件名

# 解析（A2-44）
TEXT_MAX_CHARS = 1_000_000  # 抽出的文字最多 100 万字（约 500 页），再多请拆开传
TEXT_MIN_CHARS = 20  # 少于这么多字算没读出文字（扫描件、图片转的 PDF）
GARBLED_MAX_PERMILLE = 5  # 认不出的字（乱码）超过千分之五算解析失败，不入库
