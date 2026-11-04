"""前端直传文件（A1-49，A）：两步，文件不经过中台。

1. `POST /api/storage/uploads` 申请：中台按服务的桶检查类型和大小，记一条上传记录，返回直传表单；
2. 浏览器把文件连同表单字段直接 POST 到存储（RustFS），存储按表单里的签名拒绝换名、换类型、大小不符、过期的上传；
3. `POST /api/storage/uploads/{id}/complete` 确认：中台读存储里的文件，核对大小、类型，并按文件头认真实类型，
   不符就从存储删掉。业务接口只认确认过的文件 id。
"""

from botocore.exceptions import EndpointConnectionError
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_staff
from ..models.staff import Staff
from ..models.storage import UPLOAD_DONE, UPLOAD_PENDING, UPLOAD_REJECTED, StoredFile
from ..serial.storage import file_out
from ..storage import client
from ..storage.buckets import BUCKETS
from ..storage.kinds import KINDS
from ..timeutil import utcnow

router = APIRouter(prefix="/api/storage", tags=["对象存储"])


def uploader_of(staff: Staff) -> str:
    # 现在只有后台账号能登录；居民会话令牌（A3-05）做好后，居民按 resident:<id> 记
    return f"staff:{staff.id}"


class UploadIn(BaseModel):
    service: str = Field(description="哪个服务的桶，如 tickets、album")
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int = Field(description="文件字节数，浏览器 File.size")


@router.post("/uploads")
def create_upload(body: UploadIn, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    bucket = BUCKETS.get(body.service)
    if not bucket or not bucket.browser_upload:
        raise HTTPException(400, f"没有「{body.service}」这个上传用途")
    if body.content_type not in bucket.kinds:
        raise HTTPException(400, f"只能上传{bucket.kinds_text()}")
    if body.size <= 0:
        raise HTTPException(400, "文件是空的")
    if body.size > bucket.max_bytes:
        raise HTTPException(400, f"文件不能超过 {bucket.max_mb} MB")
    f = StoredFile(
        service=body.service,
        key=client.new_key(body.content_type),
        filename=body.filename,
        content_type=body.content_type,
        size=body.size,
        uploader=uploader_of(staff),
    )
    db.add(f)
    db.commit()
    form = client.presign_upload(bucket, f.key, f.content_type, f.size)
    return {"id": f.id, "url": form["url"], "fields": form["fields"], "expires_in": client.UPLOAD_EXPIRES}


@router.post("/uploads/{file_id}/complete")
def complete_upload(file_id: int, staff: Staff = Depends(current_staff), db: Session = Depends(get_db)):
    f = db.get(StoredFile, file_id)
    if not f or f.uploader != uploader_of(staff):
        raise HTTPException(404, "没有这次上传")
    if f.status == UPLOAD_REJECTED:
        raise HTTPException(400, "这个文件没通过检查，已删除，请重新上传")
    bucket = BUCKETS[f.service]
    if f.status == UPLOAD_PENDING:
        try:
            stored = client.inspect(bucket, f.key)
        except EndpointConnectionError as e:
            raise HTTPException(503, "文件存储暂时连不上，请稍后再试") from e
        if stored is None:
            raise HTTPException(400, "文件还没传上来，请重新上传")
        if (
            stored.size != f.size
            or stored.content_type != f.content_type
            or not KINDS[f.content_type].matches(stored.head)
        ):
            client.delete(bucket, f.key)
            f.status = UPLOAD_REJECTED
            db.commit()
            raise HTTPException(400, f"文件内容不是 {KINDS[f.content_type].label}，已删除，请重新选择")
        f.status = UPLOAD_DONE
        f.done_at = utcnow()
        db.commit()
    return {**file_out(f), "url": client.temp_link(bucket, f.key)}
