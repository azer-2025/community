"""前端直传的两步（A1-49）：申请直传表单、传完确认。后台账号（routers/storage.py）和居民端服务（如相册）共用。

上传人记成 staff:<账号 id> 或 resident:<居民 id>，确认时只认申请的那个人。
"""

from botocore.exceptions import EndpointConnectionError
from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..models.storage import UPLOAD_DONE, UPLOAD_PENDING, UPLOAD_REJECTED, StoredFile
from ..storage import client
from ..storage.buckets import BUCKETS
from ..storage.kinds import KINDS
from ..timeutil import utcnow


def start_upload(db: Session, service: str, filename: str, content_type: str, size: int, uploader: str) -> dict:
    """按服务的桶检查类型和大小，记一条上传记录，返回直传表单。"""
    bucket = BUCKETS.get(service)
    if not bucket or not bucket.browser_upload:
        raise HTTPException(400, f"没有「{service}」这个上传用途")
    if content_type not in bucket.kinds:
        raise HTTPException(400, f"只能上传{bucket.kinds_text()}")
    if size <= 0:
        raise HTTPException(400, "文件是空的")
    if size > bucket.max_bytes:
        raise HTTPException(400, f"文件不能超过 {bucket.max_mb} MB")
    f = StoredFile(
        service=service,
        key=client.new_key(content_type),
        filename=filename,
        content_type=content_type,
        size=size,
        uploader=uploader,
    )
    db.add(f)
    db.commit()
    form = client.presign_upload(bucket, f.key, f.content_type, f.size)
    return {"id": f.id, "url": form["url"], "fields": form["fields"], "expires_in": client.UPLOAD_EXPIRES}


def finish_upload(db: Session, file_id: int, uploader: str, service: str | None = None) -> StoredFile:
    """确认传完：读存储里的文件，核对大小、类型，按文件头认真实类型，不符就从存储删掉。重复确认直接返回。"""
    f = db.get(StoredFile, file_id)
    if not f or f.uploader != uploader or (service and f.service != service):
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
            reject(db, f)
            raise HTTPException(400, f"文件内容不是 {KINDS[f.content_type].label}，已删除，请重新选择")
        f.status = UPLOAD_DONE
        f.done_at = utcnow()
        db.commit()
    return f


def reject(db: Session, f: StoredFile) -> None:
    """文件不能用：从存储删掉，记成已拒绝。"""
    client.delete(BUCKETS[f.service], f.key)
    f.status = UPLOAD_REJECTED
    db.commit()
