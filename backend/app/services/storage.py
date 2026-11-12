"""前端直传的两步（A1-49）：申请直传表单、传完确认。后台账号（routers/storage.py）、居民端服务（如相册）、
企业端服务（如办公助手）共用。大文件（会议录音）用分片上传：申请 → 按片要上传链接、逐片 PUT → 合并后确认。

上传人记成 staff:<账号 id>、resident:<居民 id> 或 member:<企业成员 id>，确认时只认申请的那个人。
"""

import math

from botocore.exceptions import EndpointConnectionError
from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..models.storage import UPLOAD_DONE, UPLOAD_PENDING, UPLOAD_REJECTED, StoredFile
from ..storage import client
from ..storage.buckets import BUCKETS
from ..storage.kinds import KINDS
from ..timeutil import utcnow


def _new_file(service: str, filename: str, content_type: str, size: int, uploader: str) -> StoredFile:
    """按服务的桶检查类型和大小，返回还没入库的上传记录。"""
    bucket = BUCKETS.get(service)
    if not bucket or not bucket.browser_upload:
        raise HTTPException(400, f"没有「{service}」这个上传用途")
    if content_type not in bucket.kinds:
        raise HTTPException(415, f"只能上传{bucket.kinds_text()}")
    if size <= 0:
        raise HTTPException(400, "文件是空的")
    if size > bucket.max_bytes:
        raise HTTPException(413, f"文件不能超过 {bucket.max_mb} MB")
    return StoredFile(
        service=service,
        key=client.new_key(content_type),
        filename=filename,
        content_type=content_type,
        size=size,
        uploader=uploader,
    )


def start_upload(db: Session, service: str, filename: str, content_type: str, size: int, uploader: str) -> dict:
    """按服务的桶检查类型和大小，记一条上传记录，返回直传表单。"""
    f = _new_file(service, filename, content_type, size, uploader)
    db.add(f)
    db.commit()
    form = client.presign_upload(BUCKETS[service], f.key, f.content_type, f.size)
    return {"id": f.id, "url": form["url"], "fields": form["fields"], "expires_in": client.UPLOAD_EXPIRES}


def start_multipart(
    db: Session, service: str, filename: str, content_type: str, size: int, uploader: str
) -> StoredFile:
    """分片上传第一步：检查类型和大小，在存储端开一个分片上传，记一条上传记录。不提交，调用方和业务记录一起提交。"""
    f = _new_file(service, filename, content_type, size, uploader)
    try:
        f.multipart_id = client.start_multipart(BUCKETS[service], f.key, content_type)
    except EndpointConnectionError as e:
        raise HTTPException(503, "文件存储暂时连不上，请稍后再试") from e
    db.add(f)
    return f


def part_plan(f: StoredFile, part_bytes: int, link_seconds: int) -> dict:
    """分片上传第二步：一共几片、哪些已经传了、没传的每片的上传链接（PUT）。断了重新要一次就能接着传。"""
    if f.status != UPLOAD_PENDING or not f.multipart_id:
        raise HTTPException(400, "这个文件已经传完了")
    bucket = BUCKETS[f.service]
    total = math.ceil(f.size / part_bytes)
    try:
        done = {p["PartNumber"] for p in client.uploaded_parts(bucket, f.key, f.multipart_id)}
    except EndpointConnectionError as e:
        raise HTTPException(503, "文件存储暂时连不上，请稍后再试") from e
    links = {
        n: client.presign_part(bucket, f.key, f.multipart_id, n, link_seconds)
        for n in range(1, total + 1)
        if n not in done
    }
    return {"part_size": part_bytes, "parts": total, "done": sorted(done), "links": links, "expires_in": link_seconds}


def finish_multipart(db: Session, file_id: int, uploader: str, service: str, part_bytes: int) -> StoredFile:
    """分片上传最后一步：核对每片都传齐了、大小对，合并成一个文件，再和表单直传一样确认（大小、类型、文件头）。"""
    f = db.get(StoredFile, file_id)
    if not f or f.uploader != uploader or f.service != service:
        raise HTTPException(404, "没有这次上传")
    if f.multipart_id:
        bucket = BUCKETS[f.service]
        try:
            parts = client.uploaded_parts(bucket, f.key, f.multipart_id)
        except EndpointConnectionError as e:
            raise HTTPException(503, "文件存储暂时连不上，请稍后再试") from e
        total = math.ceil(f.size / part_bytes)
        missing = sorted(set(range(1, total + 1)) - {p["PartNumber"] for p in parts})
        if missing:
            raise HTTPException(400, f"还有 {len(missing)} 片没传完，请接着上传")
        if [p["PartNumber"] for p in parts] != list(range(1, total + 1)) or sum(p["Size"] for p in parts) != f.size:
            client.abort_multipart(bucket, f.key, f.multipart_id)
            f.multipart_id = None
            f.status = UPLOAD_REJECTED
            db.commit()
            raise HTTPException(400, "传上来的分片和文件大小对不上，已删除，请重新上传")
        client.complete_multipart(bucket, f.key, f.multipart_id, parts)
        f.multipart_id = None
        db.commit()
    return finish_upload(db, f.id, uploader, service)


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
            raise HTTPException(415, f"文件内容不是 {KINDS[f.content_type].label}，已删除，请重新选择")
        f.status = UPLOAD_DONE
        f.done_at = utcnow()
        db.commit()
    return f


def reject(db: Session, f: StoredFile) -> None:
    """文件不能用：从存储删掉（分片上传还没合并的，放弃已传的分片），记成已拒绝。"""
    if f.multipart_id:
        client.abort_multipart(BUCKETS[f.service], f.key, f.multipart_id)
        f.multipart_id = None
    else:
        client.delete(BUCKETS[f.service], f.key)
    f.status = UPLOAD_REJECTED
    db.commit()
