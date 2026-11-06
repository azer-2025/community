"""企业知识库（A）：企业管理员上传的制度、手册、表格（A2-43）。"""

from ..kinds import DOCUMENTS
from . import Bucket

BUCKET = Bucket(
    label="企业知识库：企业上传的制度、手册、表格",
    owner="A",
    kinds=DOCUMENTS,
    max_mb=50,  # docs/rules/enterprise_kb.md
    browser_upload=True,
)
