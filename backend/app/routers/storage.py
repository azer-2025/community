"""前端直传文件（A1-49，A）：两步，文件不经过中台。

1. `POST /api/storage/uploads` 申请：中台按服务的桶检查类型和大小，记一条上传记录，返回直传表单；
2. 浏览器把文件连同表单字段直接 POST 到存储（RustFS），存储按表单里的签名拒绝换名、换类型、大小不符、过期的上传；
3. `POST /api/storage/uploads/{id}/complete` 确认：中台读存储里的文件，核对大小、类型，并按文件头认真实类型，
   不符就从存储删掉。业务接口只认确认过的文件 id。

这里是后台账号用的；居民端各服务在自己的接口里调 services/storage.py 的同样两步（如相册要先查家庭空间）。
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_staff
from ..models.staff import Staff
from ..serial.storage import file_out
from ..services.storage import finish_upload, start_upload
from ..storage import client
from ..storage.buckets import BUCKETS

router = APIRouter(prefix="/api/storage", tags=["对象存储"])


def uploader_of(staff: Staff) -> str:
    return f"staff:{staff.id}"


class UploadIn(BaseModel):
    service: str = Field(description="哪个服务的桶，如 tickets、album")
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int = Field(description="文件字节数，浏览器 File.size")


@router.post("/uploads")
def create_upload(body: UploadIn, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    return start_upload(db, body.service, body.filename, body.content_type, body.size, uploader_of(staff))


@router.post("/uploads/{file_id}/complete")
def complete_upload(file_id: int, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    f = finish_upload(db, file_id, uploader_of(staff))
    return {**file_out(f), "url": client.temp_link(BUCKETS[f.service], f.key)}
