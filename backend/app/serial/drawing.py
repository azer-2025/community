"""AI 绘画作品 → 居民端 JSON。图片给临时链接（10 分钟有效），页面每次打开重新取。"""

from ..models.drawing import DrawingWork
from ..models.storage import StoredFile
from ..rules.drawing import KINDS, STATUS
from ..services import drawing
from ..timeutil import iso

FAILED_TEXT = "这次没画出来，没有扣次数，可以换张照片再试一次"


def work_out(work: DrawingWork, files: dict[int, StoredFile], names: dict[str, str], ahead: int = 0) -> dict:
    """files：作品用到的 stored_file（编号 → 记录）；names：风格、模板编号 → 名字。"""
    source = files.get(work.source_file_id) if work.source_file_id else None
    out = {
        "id": work.id,
        "kind": work.kind,
        "kind_name": KINDS[work.kind][0],
        "style": work.style,
        "style_name": names.get(work.style, work.style),
        "text": work.text,
        "cost": work.cost,
        "status": work.status,
        "status_name": STATUS[work.status],
        "created_at": iso(work.created_at),
        "done_at": iso(work.done_at),
        "photo": drawing.link(source.key) if source else None,
        "images": [drawing.link(files[i].key) for i in work.result_file_ids if i in files],
        "thumbs": [drawing.link(files[i].key) for i in work.thumb_file_ids if i in files],
        "error": FAILED_TEXT if work.status == "failed" else "",
    }
    if work.status in ("queued", "running"):
        out["ahead"] = ahead
        out["wait_seconds"] = (ahead + 1) * drawing.SECONDS_PER_WORK
    return out
