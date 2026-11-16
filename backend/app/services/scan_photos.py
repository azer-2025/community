"""拍照识别共用（D-133）：慢病拍血压计、报告解读拍化验单、健身拍动作照片。

和用药提醒拍药盒一样（D-108）：居民直传到本服务的桶 → 确认传完 → 下载到临时目录交给看图模型 → 不管认没认出来，照片都从存储删掉，
只留识别结果。照片不进数据库、不长期保存（医疗类照片按敏感数据处理）。
"""

import json
import re
import tempfile
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy.orm import Session

from ..models.storage import StoredFile
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from . import storage as uploads


def uploader_of(resident_id: int) -> str:
    return f"resident:{resident_id}"


@contextmanager
def downloaded(db: Session, service: str, uploader: str, file_ids: list[int], most: int) -> Iterator[list[Path]]:
    """核对传上来的 1～most 张照片，下载到临时目录给调用方用；用完（成功、失败都算）把照片从存储和上传记录里删掉。"""
    ids = list(dict.fromkeys(file_ids))
    if not 1 <= len(ids) <= most:
        raise HTTPException(400, f"请拍 1～{most} 张照片")
    files = [uploads.finish_upload(db, i, uploader, service) for i in ids]
    bucket = BUCKETS[service]
    try:
        with tempfile.TemporaryDirectory(prefix=f"{service}-") as tmp:
            paths = []
            for n, f in enumerate(files):
                path = Path(tmp) / f"photo{n}.{f.key.rsplit('.', 1)[-1]}"
                path.write_bytes(storage.read(bucket, f.key))
                paths.append(path)
            yield paths
    finally:
        for f in files:
            storage.delete(bucket, f.key)
            db.delete(db.get(StoredFile, f.id))
        db.commit()


def json_of(text: str) -> dict | None:
    """模型回复里的 JSON 对象（模型有时会套一层 ```json 代码块、前后多说几句）；不是对象返回 None。"""
    match = re.search(r"\{.*\}", text or "", re.S)
    try:
        data = json.loads(match.group(0)) if match else None
    except json.JSONDecodeError:
        return None
    return data if isinstance(data, dict) else None
