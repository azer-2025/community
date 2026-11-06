"""对象存储的上传记录（A1-49，A）：前端直传一次一条，传完由中台校验后才算数。"""

from datetime import datetime

from sqlalchemy import DateTime, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from ..db import Base
from ..timeutil import utcnow

UPLOAD_PENDING = "pending"  # 已发直传表单，还没确认传完
UPLOAD_DONE = "done"  # 传完并通过校验，可以使用
UPLOAD_REJECTED = "rejected"  # 传上来的文件和申请时不符，已从存储删除


class StoredFile(Base):
    """存储里的一个文件。业务表（报修照片、相册照片…）引用这里的 id，不直接存存储地址。"""

    __tablename__ = "stored_file"
    __table_args__ = (UniqueConstraint("service", "key"),)
    id: Mapped[int] = mapped_column(primary_key=True)
    service: Mapped[str] = mapped_column(String(40))  # 哪个服务的桶，app/storage/buckets/<域>.py 的域名
    key: Mapped[str] = mapped_column(String(200))  # 桶里的路径，如 2026/11/04/<随机>.jpg
    filename: Mapped[str] = mapped_column(String(200))  # 居民手机上的原文件名，只用来显示
    content_type: Mapped[str] = mapped_column(String(60))
    size: Mapped[int] = mapped_column(Integer)
    uploader: Mapped[str] = mapped_column(
        String(40), index=True
    )  # staff:<账号 id>、resident:<居民 id>、member:<企业成员 id>
    status: Mapped[str] = mapped_column(String(10), default=UPLOAD_PENDING)
    # 分片上传（大文件，如会议录音）时存储端的 UploadId；传完合并后清空。表单直传的一直是空
    multipart_id: Mapped[str | None] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utcnow)
    done_at: Mapped[datetime | None] = mapped_column(DateTime)
