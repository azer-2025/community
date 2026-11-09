"""企业知识库 · 文档（A2-42～A2-44）：管理员上传、改可见范围、删除；成员看对自己可见的文档和解析出的文字。

企业端成员令牌（deps.current_member）。规则见 docs/rules/enterprise_kb.md，流程见 app/services/enterprise_kb.py。
"""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import current_member, require_enterprise
from ..models.enterprise import Department, Member
from ..models.enterprise_kb import READY, KbDocument
from ..models.storage import StoredFile
from ..rules import enterprise_kb as rules
from ..rules.enterprise import ADMIN, ROLES
from ..serial.enterprise_kb import document_out
from ..services import enterprise_kb as kb
from ..storage import client

router = APIRouter(prefix="/api/enterprise/kb", tags=["企业知识库"])

admin_only = require_enterprise(ADMIN)


def _outs(db: Session, docs: list[KbDocument]) -> list[dict]:
    """一批文档转 JSON：文件、上传人、可见部门一次查出来。"""
    if not docs:
        return []
    files = {f.id: f for f in db.scalars(select(StoredFile).where(StoredFile.id.in_([d.file_id for d in docs])))}
    people = {m.id: m for m in db.scalars(select(Member).where(Member.id.in_({d.uploader_id for d in docs})))}
    scopes = kb.departments_of(db, [d.id for d in docs])
    dept_ids = {i for ids in scopes.values() for i in ids}
    depts = {d.id: d for d in db.scalars(select(Department).where(Department.id.in_(dept_ids)))} if dept_ids else {}
    return [document_out(d, files[d.file_id], people[d.uploader_id], [depts[i] for i in scopes[d.id]]) for d in docs]


@router.get("/config")
def upload_config(member: Member = Depends(current_member)):
    """页面上传前要知道的：格式、上限、标题长度、能选的角色。"""
    return {
        "types": {ext: name for ext, (_, name) in rules.FILE_TYPES.items()},
        "file_max_mb": rules.FILE_MAX_MB,
        "title_max": rules.TITLE_MAX,
        "roles": ROLES,
    }


class UploadIn(BaseModel):
    filename: str = Field(min_length=1, max_length=200)
    size: int


@router.post("/uploads")
def start_upload(body: UploadIn, db: Session = Depends(get_db), admin: Member = Depends(admin_only)):
    """第一步：申请直传表单（用法同 docs/storage.md「前端直传」第 2 步）。"""
    return kb.start_upload(db, admin, body.filename, body.size)


class DocumentIn(BaseModel):
    file_id: int
    title: str = Field("", max_length=200)
    department_ids: list[int] = []
    roles: list[str] = []


@router.post("/documents")
def create_document(body: DocumentIn, db: Session = Depends(get_db), admin: Member = Depends(admin_only)):
    """第二步：文件直传完了，登记文档和可见范围，后台开始解析。"""
    doc = kb.create(db, admin, body.file_id, body.title, body.department_ids, body.roles)
    return _outs(db, [doc])[0]


@router.get("/documents")
def list_documents(db: Session = Depends(get_db), member: Member = Depends(current_member)):
    """能看到的文档，新的在前：管理员看全部，成员看对自己可见的。"""
    return _outs(db, kb.visible(db, member))


@router.get("/documents/{doc_id}")
def get_document(doc_id: int, db: Session = Depends(get_db), member: Member = Depends(current_member)):
    """文档详情：解析出的文字、原件的临时下载链接（10 分钟有效）。"""
    doc = kb.get(db, member, doc_id)
    out = _outs(db, [doc])[0]
    out["text"] = doc.text if doc.status == READY else ""
    out["url"] = client.temp_link(kb.BUCKET, db.get(StoredFile, doc.file_id).key)
    return out


class DocumentPatch(BaseModel):
    title: str | None = Field(None, max_length=200)
    department_ids: list[int] | None = None
    roles: list[str] | None = None


@router.patch("/documents/{doc_id}")
def update_document(
    doc_id: int, body: DocumentPatch, db: Session = Depends(get_db), admin: Member = Depends(admin_only)
):
    """改标题、可见范围：不传的不改；部门、角色传空列表 = 不限。"""
    doc = kb.update(db, kb.get(db, admin, doc_id), body.title, body.department_ids, body.roles)
    return _outs(db, [doc])[0]


@router.delete("/documents/{doc_id}")
def delete_document(doc_id: int, db: Session = Depends(get_db), admin: Member = Depends(admin_only)):
    kb.remove(db, kb.get(db, admin, doc_id))
    return {"ok": True}


@router.post("/documents/{doc_id}/retry")
def retry(doc_id: int, db: Session = Depends(get_db), admin: Member = Depends(admin_only)):
    return _outs(db, [kb.retry(db, kb.get(db, admin, doc_id))])[0]
