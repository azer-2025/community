"""证件照（A，D-132）转 JSON。"""

from ..models.idphoto import IdPhotoWork
from ..models.storage import StoredFile
from ..rules import idphoto as rules
from ..timeutil import cn_iso

STATUS_TEXT = {"queued": "排队中", "running": "生成中", "done": "好了", "failed": "没生成出来"}
FAILED_HINT = "没生成出来，不扣次数。换一张正脸、光线均匀的自拍再试试"


def title_of(work: IdPhotoWork) -> str:
    if work.kind == "id":
        return f"{rules.SPECS[work.spec][0]} · {rules.BACKGROUNDS[work.background][0]}底"
    return f"形象照 · {rules.OUTFITS[work.outfit]}"


def work_out(work: IdPhotoWork, links: dict[int, str]) -> dict:
    spec = rules.SPECS.get(work.spec)
    return {
        "id": work.id,
        "kind": work.kind,
        "title": title_of(work),
        "spec": work.spec,
        "size_text": f"{spec[1]}×{spec[2]} 像素 · {spec[3]}×{spec[4]} 毫米" if spec else "",
        "background": work.background,
        "outfit": work.outfit,
        "status": work.status,
        "status_text": STATUS_TEXT[work.status],
        "error": FAILED_HINT if work.status == "failed" else "",
        "source": links.get(work.source_id),
        "result": links.get(work.result_id) if work.result_id else None,
        "sheet": links.get(work.sheet_id) if work.sheet_id else None,
        "sheet_count": work.sheet_count,
        "ai_label": "AI 生成",
        "created_at": cn_iso(work.created_at),
    }


def file_ids(work: IdPhotoWork) -> list[int]:
    return [i for i in (work.source_id, work.result_id, work.sheet_id) if i]


def links_for(files: list[StoredFile], link) -> dict[int, str]:
    return {f.id: link(f) for f in files}
