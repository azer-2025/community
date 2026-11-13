"""证件照（A，D-132）：居民上传自拍，生成证件照（按规格裁剪、换底色、冲印版）或职业形象照。规则见 docs/rules/idphoto.md。

一件作品一行：排队中 queued → 生成中 running → 好了 done / 失败 failed。自拍、结果都存在 hys-idphoto 桶，表里只记 stored_file 编号。
"""

from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow


class IdPhotoWork(Base):
    __tablename__ = "idphoto_work"
    id: Mapped[int] = mapped_column(primary_key=True)
    resident_id: Mapped[int] = mapped_column(ForeignKey("resident.id"), index=True)
    kind: Mapped[str] = mapped_column(String(10))  # id 证件照、pro 职业形象照
    spec: Mapped[str] = mapped_column(String(20), default="")  # 证件照规格，rules.SPECS 的键
    background: Mapped[str] = mapped_column(String(10), default="")  # 证件照底色，rules.BACKGROUNDS 的键
    outfit: Mapped[str] = mapped_column(String(10), default="")  # 形象照服装，rules.OUTFITS 的键
    status: Mapped[str] = mapped_column(String(10), default="queued")
    error: Mapped[str] = mapped_column(Text, default="")
    source_id: Mapped[int] = mapped_column(ForeignKey("stored_file.id"))  # 自拍（转正、压过的）
    result_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))  # 单张（证件照按规格像素）
    sheet_id: Mapped[int | None] = mapped_column(ForeignKey("stored_file.id"))  # 冲印版（证件照才有）
    sheet_count: Mapped[int] = mapped_column(Integer, default=0)  # 冲印版排了几张
    cost_yuan: Mapped[float] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
