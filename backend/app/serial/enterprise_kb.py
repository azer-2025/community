from ..models.enterprise import Department, Member
from ..models.enterprise_kb import STATUS_NAMES, KbDocument
from ..models.storage import StoredFile
from ..rules.enterprise import ROLES
from ..rules.enterprise_kb import FILE_TYPES
from ..timeutil import cn_iso


def scope_text(roles: list[str], departments: list[Department]) -> str:
    """可见范围的一句话：全企业 / 研发部、产品部 / 管理员 / 研发部的成员。"""
    who = "、".join(d.name for d in departments)
    role = "、".join(ROLES[r] for r in roles)
    if who and role:
        return f"{who}的{role}"
    return who or role or "全企业"


def document_out(doc: KbDocument, f: StoredFile, uploader: Member, departments: list[Department]) -> dict:
    ext = "." + f.filename.rsplit(".", 1)[-1].lower() if "." in f.filename else ""
    return {
        "id": doc.id,
        "title": doc.title,
        "filename": f.filename,
        "format": FILE_TYPES[ext][1] if ext in FILE_TYPES else "",
        "size": f.size,
        "roles": doc.roles,
        "department_ids": [d.id for d in departments],
        "scope": scope_text(doc.roles, departments),
        "status": doc.status,
        "status_text": STATUS_NAMES[doc.status],
        "error": doc.error,
        "chars": doc.chars,
        "pages": doc.pages,
        "uploader": uploader.name,
        "created_at": cn_iso(doc.created_at),
        "parsed_at": cn_iso(doc.parsed_at),
    }
