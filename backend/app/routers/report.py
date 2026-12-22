"""报告解读（A，D-133）：居民端接口，用居民会话令牌。拍体检单、化验单（1～6 页）→ 文字识别 + 大模型抽成指标、大白话解释、
标出要复查的和建议看哪个科；历史报告、详情、删除。规则见 docs/rules/report.md。
报告按敏感数据处理：只有本人和授权家属（D-208）能看，看老人的带 resident_id。
"""

from fastapi import APIRouter, Depends, Query, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from ..ai.client import new_http
from ..db import get_db
from ..deps import current_resident
from ..models.houses import Resident
from ..rules import report as rules
from ..serial.report import DISCLAIMER, report_brief, report_out
from ..services import report as svc
from ..services import scan_photos
from ..services.resident_points import charge
from ..services.storage import start_upload

router = APIRouter(prefix="/api/report", tags=["报告解读"])


@router.get("/people")
def people(me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """能看谁的报告：自己、我是授权家属的老人（kind：me / authorized）。"""
    return [{"id": r.id, "name": r.name, "me": kind == "me", "kind": kind} for r, kind in svc.people(db, me)]


@router.get("/reports")
def list_reports(
    resident_id: int | None = Query(None), me: Resident = Depends(current_resident), db: Session = Depends(get_db)
):
    """历史报告，新的在前。"""
    patient = svc.patient_of(db, me, resident_id)
    return {
        "person": {"id": patient.id, "name": patient.name, "me": patient.id == me.id},
        "reports": [report_brief(r) for r in svc.reports(db, patient)],
        "pages_max": rules.PAGES_MAX,
        "disclaimer": DISCLAIMER,
    }


class UploadIn(BaseModel):
    resident_id: int | None = None
    filename: str = Field(min_length=1, max_length=200)
    content_type: str
    size: int


@router.post("/uploads")
def create_upload(body: UploadIn, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """申请直传一页报告照片（docs/storage.md「前端直传」）。"""
    svc.patient_of(db, me, body.resident_id)
    return start_upload(db, svc.SERVICE, body.filename, body.content_type, body.size, scan_photos.uploader_of(me.id))


class ReportIn(BaseModel):
    resident_id: int | None = Field(None, description="谁的报告，不填是自己")
    file_ids: list[int] = Field(description=f"传完的照片，1～{rules.PAGES_MAX} 页")
    note: str = Field("", max_length=200)


@router.post("/reports", status_code=201)
def create_report(
    request: Request,
    response: Response,
    body: ReportIn,
    me: Resident = Depends(current_resident),
    db: Session = Depends(get_db),
):
    """识别并解读（几十秒），存成一份报告；照片认完就删。"""
    patient = svc.patient_of(db, me, body.resident_id)
    with charge(request, response, me, "report"):
        with new_http() as http:
            row = svc.create(http, db, me, patient, body.file_ids, body.note)
        return report_out(row, me.id)


@router.get("/reports/{report_id}")
def report_detail(report_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    return report_out(svc.report_of(db, me, report_id), me.id)


@router.delete("/reports/{report_id}", status_code=204)
def delete_report(report_id: int, me: Resident = Depends(current_resident), db: Session = Depends(get_db)):
    """删报告：本人或上传的人能删。"""
    svc.remove(db, me, report_id)
