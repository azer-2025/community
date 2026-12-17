"""证件照（A，D-132）：居民端接口，用居民会话令牌。规则见 docs/rules/idphoto.md。

自拍（居民端统一拍照组件，POST /api/resident/uploads）→ `POST /api/idphoto/works` 建作品（排队中，后台生成）→ 轮询
`GET /api/idphoto/works/{id}` 等好了 → 看单张、冲印版，下载。职业形象照同一个接口，kind=pro。
"""

from fastapi import APIRouter, BackgroundTasks, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..config import DASHSCOPE_API_KEY
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..models.idphoto import IdPhotoWork
from ..models.storage import StoredFile
from ..rules import idphoto as rules
from ..serial.idphoto import file_ids, links_for, work_out
from ..services import idphoto as svc

router = APIRouter(prefix="/api/idphoto", tags=["证件照"])


def _out(db: Session, works: list[IdPhotoWork]) -> list[dict]:
    ids = [i for w in works for i in file_ids(w)]
    files = list(db.scalars(select(StoredFile).where(StoredFile.id.in_(ids)))) if ids else []
    links = links_for(files, svc.link)
    by_id = {f.id: f for f in files}
    return [
        {
            **work_out(w, links),
            "result_bytes": by_id[w.result_id].size if w.result_id in by_id else None,
        }
        for w in works
    ]


@router.get("/meta")
def meta(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """规格表、底色、形象照服装、今天还能生成几张。"""
    return {
        "specs": [
            {
                "key": k,
                "name": name,
                "width": w,
                "height": h,
                "mm": f"{wm}×{hm}",
                "backgrounds": list(bgs),
            }
            for k, (name, w, h, wm, hm, bgs) in rules.SPECS.items()
        ],
        "backgrounds": {k: {"name": n, "color": c} for k, (n, c) in rules.BACKGROUNDS.items()},
        "outfits": rules.OUTFITS,
        "daily_max": rules.DAILY_MAX,
        "left_today": max(rules.DAILY_MAX - svc.used_today(db, me), 0),
        "ready": bool(DASHSCOPE_API_KEY),
    }


class WorkIn(BaseModel):
    file_id: int = Field(description="POST /api/resident/uploads 传好的自拍")
    kind: str = Field(description="id 证件照、pro 职业形象照")
    spec: str = ""
    background: str = ""
    outfit: str = ""


@router.post("/works")
def create_work(
    body: WorkIn,
    tasks: BackgroundTasks,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """建一件作品，后台生成（半分钟到一分钟），居民端轮询作品详情。"""
    work = svc.start(db, me, body.file_id, body.kind, body.spec, body.background, body.outfit)
    tasks.add_task(svc.generate, work.id)
    return _out(db, [work])[0]


@router.get("/works")
def list_works(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """我的作品，新的在前。"""
    svc.expire_stale(db, me)
    works = list(
        db.scalars(select(IdPhotoWork).where(IdPhotoWork.resident_id == me.id).order_by(IdPhotoWork.id.desc()))
    )
    return {"items": _out(db, works)}


@router.get("/works/{work_id}")
def get_work(work_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    svc.expire_stale(db, me)
    return _out(db, [svc.own(db, me, work_id)])[0]


@router.delete("/works/{work_id}", status_code=204)
def delete_work(work_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """删掉作品，自拍和结果文件一起删。"""
    svc.delete(db, svc.own(db, me, work_id))
