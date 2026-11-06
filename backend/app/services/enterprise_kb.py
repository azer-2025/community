"""企业知识库 · 文档（A2-42～A2-44，规则见 docs/rules/enterprise_kb.md）。

流程：管理员申请直传表单 → 浏览器把文件直传到存储 → 登记文档（核对文件、记可见范围）→ 后台线程解析成文字
（app/docparse.py）→ 已解析 / 解析失败。服务重启时没解析完的从 `resume_unfinished()` 接着做。
"""

import logging
import tempfile
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi import HTTPException
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .. import docparse
from ..db import SessionLocal
from ..models.enterprise import Member
from ..models.enterprise_kb import FAILED, PARSING, READY, KbDocument, KbScope
from ..models.storage import StoredFile
from ..rules import enterprise_kb as rules
from ..rules.enterprise import ADMIN
from ..storage import client as storage
from ..storage.buckets import BUCKETS
from ..timeutil import utcnow
from . import storage as uploads
from .enterprise import check_role, department_of, uploader_of

logger = logging.getLogger(__name__)

SERVICE = "enterprise_kb"
BUCKET = BUCKETS[SERVICE]


def content_type_of(filename: str) -> str:
    """按扩展名认格式；浏览器报的类型不可靠（xlsx 常报成 application/octet-stream）。"""
    content_type = docparse.content_type_of(filename)
    if not content_type:
        names = "、".join(name for _, name in rules.FILE_TYPES.values())
        hint = "（老的 doc、xls 请先另存为 docx、xlsx）" if Path(filename).suffix.lower() in (".doc", ".xls") else ""
        raise HTTPException(400, f"只能上传{names}格式的文档{hint}")
    return content_type


def start_upload(db: Session, admin: Member, filename: str, size: int) -> dict:
    """第一步：按格式和大小检查，返回直传表单。"""
    return uploads.start_upload(db, SERVICE, filename, content_type_of(filename), size, uploader_of(admin))


def _scope(db: Session, enterprise_id: int, department_ids: Iterable[int], roles: Iterable[str]) -> tuple[list, list]:
    """核对可见范围：部门都是本企业的、角色都认识；去重并排好序。"""
    departments = sorted({department_of(db, enterprise_id, d).id for d in department_ids})
    return departments, sorted({check_role(r) for r in roles})


def create(
    db: Session, admin: Member, file_id: int, title: str, department_ids: list[int], roles: list[str]
) -> KbDocument:
    """第二步：文件传完了，核对文件、登记文档和可见范围，排进后台解析。标题不填用文件名（去掉扩展名）。"""
    departments, roles = _scope(db, admin.enterprise_id, department_ids, roles)
    f = uploads.finish_upload(db, file_id, uploader_of(admin), SERVICE)
    if db.scalar(select(KbDocument.id).where(KbDocument.file_id == f.id)):
        raise HTTPException(400, "这个文件已经登记过了")
    title = (title.strip() or Path(f.filename).stem.strip() or "未命名文档")[: rules.TITLE_MAX]
    doc = KbDocument(enterprise_id=admin.enterprise_id, uploader_id=admin.id, title=title, file_id=f.id, roles=roles)
    db.add(doc)
    db.flush()
    db.add_all(KbScope(document_id=doc.id, department_id=d) for d in departments)
    db.commit()
    enqueue(doc.id)
    return doc


def can_see(db: Session, member: Member, doc: KbDocument) -> bool:
    """管理员看全部；成员只看已解析好的，还要部门、角色都对上（不限的那样算对上）。没分部门的成员只能看不限部门的。"""
    if doc.enterprise_id != member.enterprise_id:
        return False
    if member.role == ADMIN:
        return True
    if doc.status != READY:
        return False
    if doc.roles and member.role not in doc.roles:
        return False
    departments = departments_of(db, [doc.id])[doc.id]
    return not departments or member.department_id in departments


def get(db: Session, member: Member, doc_id: int) -> KbDocument:
    """看不到的和不存在一样返回 404，不让人试出别人的文档。"""
    doc = db.get(KbDocument, doc_id)
    if not doc or not can_see(db, member, doc):
        raise HTTPException(404, "没有这份文档")
    return doc


def visible(db: Session, member: Member) -> list[KbDocument]:
    """这个人能看到的本企业文档，新的在前（规则同 can_see）。"""
    query = select(KbDocument).where(KbDocument.enterprise_id == member.enterprise_id)
    if member.role != ADMIN:
        query = query.where(KbDocument.status == READY)
    docs = db.scalars(query.order_by(KbDocument.created_at.desc(), KbDocument.id.desc())).all()
    if member.role == ADMIN:
        return list(docs)
    scopes = departments_of(db, [d.id for d in docs])
    return [
        d
        for d in docs
        if (not d.roles or member.role in d.roles) and (not scopes[d.id] or member.department_id in scopes[d.id])
    ]


def departments_of(db: Session, doc_ids: list[int]) -> dict[int, list[int]]:
    """每份文档限定的可见部门编号；不限的是空列表。"""
    out: dict[int, list[int]] = {i: [] for i in doc_ids}
    if doc_ids:
        for doc_id, dept_id in db.execute(
            select(KbScope.document_id, KbScope.department_id)
            .where(KbScope.document_id.in_(doc_ids))
            .order_by(KbScope.department_id)
        ):
            out[doc_id].append(dept_id)
    return out


def update(
    db: Session,
    doc: KbDocument,
    title: str | None,
    department_ids: list[int] | None,
    roles: list[str] | None,
) -> KbDocument:
    """改标题、可见范围；不传的不改。"""
    if title is not None:
        if not title.strip():
            raise HTTPException(400, "文档标题不能为空")
        doc.title = title.strip()[: rules.TITLE_MAX]
    if department_ids is not None or roles is not None:
        departments, checked = _scope(
            db,
            doc.enterprise_id,
            department_ids if department_ids is not None else departments_of(db, [doc.id])[doc.id],
            roles if roles is not None else doc.roles,
        )
        doc.roles = checked
        db.execute(delete(KbScope).where(KbScope.document_id == doc.id))
        db.add_all(KbScope(document_id=doc.id, department_id=d) for d in departments)
    db.commit()
    return doc


def remove(db: Session, doc: KbDocument) -> None:
    """删文档：存储里的原件、可见范围、上传记录一起删。"""
    f = db.get(StoredFile, doc.file_id)
    storage.delete(BUCKET, f.key)
    db.execute(delete(KbScope).where(KbScope.document_id == doc.id))
    db.delete(doc)
    db.flush()
    db.delete(f)
    db.commit()


def retry(db: Session, doc: KbDocument) -> KbDocument:
    if doc.status != FAILED:
        raise HTTPException(400, "只有解析失败的文档能重试")
    doc.status, doc.error = PARSING, ""
    db.commit()
    enqueue(doc.id)
    return doc


# ---- 后台解析 ----

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="enterprise-kb")


def _submit(doc_id: int) -> None:
    _pool.submit(process, doc_id)


enqueue: Callable[[int], None] = _submit  # 测试里换成直接调用 process


def resume_unfinished() -> int:
    """服务启动时调：上次没解析完的文档接着做。返回个数。"""
    with SessionLocal() as db:
        ids = db.scalars(select(KbDocument.id).where(KbDocument.status == PARSING)).all()
    for doc_id in ids:
        enqueue(doc_id)
    return len(ids)


def process(doc_id: int) -> None:
    """后台线程里跑：下载原件 → 抽文字 → 存。解析不了把原因写在文档上，状态改成失败。"""
    with SessionLocal() as db:
        doc = db.get(KbDocument, doc_id)
        if not doc or doc.status != PARSING:
            return
        f = db.get(StoredFile, doc.file_id)
        try:
            with tempfile.TemporaryDirectory(prefix="enterprise-kb-") as tmp:
                path = Path(tmp) / f"original.{Path(f.filename).suffix.lstrip('.').lower() or 'bin'}"
                storage.download(BUCKET, f.key, path)
                parsed = docparse.parse(path, f.content_type)
        except docparse.ParseError as e:
            _fail(db, doc, str(e))
            return
        except Exception:
            logger.exception("企业知识库文档 %s 解析出错", doc_id)
            _fail(db, doc, "解析出错，请重试；还不行请联系运营方")
            return
        doc.text, doc.chars, doc.pages = parsed.text, parsed.chars, parsed.pages
        doc.status, doc.error, doc.parsed_at = READY, "", utcnow()
        db.commit()


def _fail(db: Session, doc: KbDocument, error: str) -> None:
    db.rollback()
    doc.status, doc.error, doc.text, doc.chars, doc.pages = FAILED, error[:200], "", None, None
    doc.parsed_at = utcnow()
    db.commit()
