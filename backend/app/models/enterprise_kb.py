"""企业知识库（A，D-106）：企业上传的文档、可见范围、解析出的文字（A2-42～A2-44）。

规则见 docs/rules/enterprise_kb.md。文档原件是对象存储 enterprise_kb 桶里的一个文件（前端直传）；
传完由中台在后台线程里解析成文字（app/docparse.py），存在 text 里。分段、嵌入入库在 A3-41。
"""

from datetime import datetime

from sqlalchemy import JSON, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow

# 文档的状态：解析中 → 已解析；解析不了是「失败」，写明原因，可以重试
PARSING, READY, FAILED = "parsing", "ready", "failed"
STATUS_NAMES = {PARSING: "解析中", READY: "已解析", FAILED: "解析失败"}


class KbDocument(Base):
    __tablename__ = "enterprise_kb_document"
    __table_args__ = (Index("ix_enterprise_kb_document_list", "enterprise_id", "created_at"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    enterprise_id: Mapped[int] = mapped_column(ForeignKey("enterprise.id"))
    uploader_id: Mapped[int] = mapped_column(ForeignKey("enterprise_member.id"))  # 上传的管理员
    title: Mapped[str] = mapped_column(String(100))
    file_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"), unique=True)  # 文档原件
    # 可见角色（rules/enterprise.py 的 ROLES），空 = 不限；可见部门在 enterprise_kb_scope
    roles: Mapped[list[str]] = mapped_column(JSON, default=list)
    status: Mapped[str] = mapped_column(String(12), default=PARSING)
    error: Mapped[str] = mapped_column(String(200), default="")  # 解析失败的原因，给人看
    # 解析出的文字（写法见 app/docparse.py），可能上百万字：列表不读，用到时才读（deferred）
    text: Mapped[str] = mapped_column(Text, default="", deferred=True)
    chars: Mapped[int | None] = mapped_column(Integer)  # 正文字数
    pages: Mapped[int | None] = mapped_column(Integer)  # PDF 页数、Excel 工作表数
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    parsed_at: Mapped[datetime | None] = mapped_column(DateTime)


class KbScope(Base):
    """文档限定的可见部门：一份文档几行；没有行 = 不限部门。部门被引用时不能删（services/enterprise.py）。"""

    __tablename__ = "enterprise_kb_scope"
    document_id: Mapped[int] = mapped_column(ForeignKey("enterprise_kb_document.id"), primary_key=True)
    department_id: Mapped[int] = mapped_column(ForeignKey("enterprise_department.id"), primary_key=True, index=True)
