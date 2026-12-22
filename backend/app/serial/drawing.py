"""AI 绘画作品 → 居民端 JSON。图片给临时链接（10 分钟有效），页面每次打开重新取。"""

from ..models.drawing import DrawingWork, PrintOrder
from ..models.storage import StoredFile
from ..rules.drawing import KINDS, PRINT_FLOW, PRINT_SIZES, PRINT_STATUS, STATUS
from ..services import drawing
from ..timeutil import iso

FAILED_TEXT = "这次没画出来，没有扣次数，可以换张照片再试一次"
BLOCKED_TEXT = "{reason}。没有扣次数，换一张合适的照片再试"


def error_text(work: DrawingWork) -> str:
    """给居民看的出错原因：失败用统一的话（万相的错误码只记库）；没通过审核告诉原因（B4-65）。"""
    if work.status == "failed":
        return FAILED_TEXT
    if work.status == "blocked":
        return BLOCKED_TEXT.format(reason=work.error or "没通过审核")
    return ""


def work_out(work: DrawingWork, files: dict[int, StoredFile], names: dict[str, str], ahead: int = 0) -> dict:
    """files：作品用到的 stored_file（编号 → 记录）；names：风格、模板编号 → 名字。"""
    source = files.get(work.source_file_id) if work.source_file_id else None
    out = {
        "id": work.id,
        "kind": work.kind,
        "kind_name": (KINDS.get(work.kind) or (work.kind,))[0],
        "style": work.style,
        "style_name": names.get(work.style, work.style),
        "text": work.text,
        "cost": work.cost,
        "status": work.status,
        "status_name": STATUS.get(work.status, work.status),
        "created_at": iso(work.created_at),
        "done_at": iso(work.done_at),
        "photo": drawing.link(source.key) if source else None,
        "images": [drawing.link(files[i].key) for i in work.result_file_ids if i in files],
        "thumbs": [drawing.link(files[i].key) for i in work.thumb_file_ids if i in files],
        "media": "video" if work.kind == "animate" else "image",
        "error": error_text(work),
        "share_token": work.share_token,
        "print_sizes": drawing.print_sizes_of(work),
    }
    if work.status in ("queued", "running"):
        out["ahead"] = ahead
        out["wait_seconds"] = drawing.wait_seconds(work, ahead)
    return out


def print_out(order: PrintOrder, work: DrawingWork | None, thumb: str | None) -> dict:
    """冲印单 → JSON（居民端和后台共用）。thumb：作品缩略图临时链接。"""
    step = PRINT_FLOW.get(order.status)
    return {
        "id": order.id,
        "work_id": order.work_id,
        "work_kind": work.kind if work else "",
        "work_name": f"{(KINDS.get(work.kind) or (work.kind,))[0]}" if work else "",
        "thumb": thumb,
        "size": order.size,
        "size_name": (PRINT_SIZES.get(order.size) or (order.size,))[0],
        "qty": order.qty,
        "unit_fen": order.unit_fen,
        "amount_fen": order.amount_fen,
        "status": order.status,
        "status_name": PRINT_STATUS.get(order.status, order.status),
        "pay_no": order.pay_no,
        "pickup_code": order.pickup_code,
        "created_at": iso(order.created_at),
        "paid_at": iso(order.paid_at),
        "accepted_at": iso(order.accepted_at),
        "printed_at": iso(order.printed_at),
        "arrived_at": iso(order.arrived_at),
        "picked_at": iso(order.picked_at),
        "closed_at": iso(order.closed_at),
        "next": {"status": step[0], "role": step[1], "label": step[2]} if step else None,
    }
