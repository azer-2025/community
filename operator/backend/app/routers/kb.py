import io
from datetime import date

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import rules
from ..db import get_db
from ..deps import audit, module
from ..models import KbDoc, KbDocVersion, KnowledgeBase, QaSample, User
from ..serial import doc_out, user_brief
from ..services import agents_using_kb, doc_status, scan_text, search_kb
from ..timeutil import iso, utcnow

router = APIRouter(prefix="/api/kb", tags=["知识库"])
MAX_BYTES = 5 * 1024 * 1024


def kb_out(db: Session, k: KnowledgeBase) -> dict:
    statuses = [doc_status(d) for d in k.docs]
    return {
        "id": k.id,
        "name": k.name,
        "scope": k.scope,
        "scope_name": rules.KB_SCOPES[k.scope],
        "community": {"id": k.community.id, "name": k.community.name} if k.community else None,
        "folder": k.folder,
        "description": k.description,
        "docs": len(k.docs),
        "attention": sum(1 for s in statuses if s != "normal"),
        "agents": [{"id": a.id, "name": a.name} for a in agents_using_kb(db, k.id)],
        "qa": len(db.scalars(select(QaSample.id).where(QaSample.kb_id == k.id)).all()),
    }


@router.get("")
def tree(user: User = Depends(module("kb")), db: Session = Depends(get_db)):
    return [
        kb_out(db, k) for k in db.scalars(select(KnowledgeBase).order_by(KnowledgeBase.scope.desc(), KnowledgeBase.id))
    ]


class KbIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    scope: str
    community_id: int | None = None
    folder: str = Field("", max_length=40)
    description: str = Field("", max_length=200)


@router.post("")
def create_kb(body: KbIn, user: User = Depends(module("kb", write=True)), db: Session = Depends(get_db)):
    if body.scope not in rules.KB_SCOPES:
        raise HTTPException(400, "不认识的知识库类型")
    if body.scope == "community" and not body.community_id:
        raise HTTPException(400, "小区私有知识库要选小区")
    k = KnowledgeBase(**body.model_dump())
    if body.scope == "public":
        k.community_id = None
    db.add(k)
    audit(db, user, "kb", "新建知识库", body.name)
    db.commit()
    return {"id": k.id}


@router.get("/docs")
def docs(
    kb_id: int | None = None,
    status: str | None = None,
    q: str = "",
    user: User = Depends(module("kb")),
    db: Session = Depends(get_db),
):
    stmt = select(KbDoc).order_by(KbDoc.updated_at.desc())
    if kb_id:
        stmt = stmt.where(KbDoc.kb_id == kb_id)
    rows = [d for d in db.scalars(stmt) if (not q or q in d.title or q in d.content)]
    if status:
        rows = [d for d in rows if doc_status(d) == status]
    return [doc_out(d) for d in rows]


def get_doc(db: Session, doc_id: int) -> KbDoc:
    d = db.get(KbDoc, doc_id)
    if not d:
        raise HTTPException(404, "没有这份文档")
    return d


@router.get("/docs/{doc_id}")
def doc_detail(doc_id: int, user: User = Depends(module("kb")), db: Session = Depends(get_db)):
    d = get_doc(db, doc_id)
    versions = db.scalars(
        select(KbDocVersion).where(KbDocVersion.doc_id == d.id).order_by(KbDocVersion.version.desc())
    ).all()
    return {
        **doc_out(d, with_content=True),
        "references": [
            {
                "id": a.id,
                "name": a.name,
                "status": a.status,
                "status_name": rules.AGENT_STATUS[a.status],
                "version": a.current_version.number if a.current_version else None,
            }
            for a in agents_using_kb(db, d.kb_id)
        ],
        "history": [
            {
                "version": v.version,
                "note": v.note,
                "author": user_brief(db.get(User, v.created_by)) if v.created_by else None,
                "created_at": iso(v.created_at),
                "chars": len(v.content),
            }
            for v in versions
        ],
    }


def read_upload(f: UploadFile) -> str:
    raw = f.file.read(MAX_BYTES + 1)
    if len(raw) > MAX_BYTES:
        raise HTTPException(400, "文件不能超过 5 MB")
    name = (f.filename or "").lower()
    if name.endswith((".txt", ".md")):
        for enc in ("utf-8", "gbk"):
            try:
                return raw.decode(enc)
            except UnicodeDecodeError:
                continue
        raise HTTPException(400, "文本文件编码认不出来，请另存为 UTF-8")
    if name.endswith(".docx"):
        import docx

        return "\n".join(p.text for p in docx.Document(io.BytesIO(raw)).paragraphs)
    raise HTTPException(400, "只支持 .docx、.txt、.md 文件")


@router.post("/scan")
def scan_preview(file: UploadFile = File(...), user: User = Depends(module("kb")), db: Session = Depends(get_db)):
    """上传前预检：只扫描，不入库。"""
    text = read_upload(file)
    return {"chars": len(text), "preview": text[:3000], "scan": scan_text(db, text)}


@router.post("/docs")
def upload(
    kb_id: int = Form(...),
    title: str = Form(..., min_length=1, max_length=120),
    effective_at: str = Form(""),
    expires_at: str = Form(""),
    confirm_risk: bool = Form(False),
    file: UploadFile = File(...),
    user: User = Depends(module("kb", write=True)),
    db: Session = Depends(get_db),
):
    if not db.get(KnowledgeBase, kb_id):
        raise HTTPException(404, "没有这个知识库")
    text = read_upload(file)
    if not text.strip():
        raise HTTPException(400, "文件里没有读到文字")
    found = scan_text(db, text)
    d = KbDoc(
        kb_id=kb_id,
        title=title.strip(),
        filename=file.filename or "",
        content=text,
        effective_at=date.fromisoformat(effective_at) if effective_at else None,
        expires_at=date.fromisoformat(expires_at) if expires_at else None,
        scan=found,
        scan_ok=not found or confirm_risk,
        uploaded_by=user.id,
    )
    db.add(d)
    audit(
        db,
        user,
        "kb",
        "上传文档",
        d.title,
        f"预检命中 {len(found)} 处" + ("，运营确认入库" if found and confirm_risk else ""),
    )
    db.commit()
    return {"id": d.id, "scan": found}


class DocIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1)
    effective_at: date | None = None
    expires_at: date | None = None
    note: str = Field("", max_length=200)


@router.put("/docs/{doc_id}")
def update_doc(doc_id: int, body: DocIn, user: User = Depends(module("kb", write=True)), db: Session = Depends(get_db)):
    """改文档：内容变了就存一个历史版本、版本号加一、重新预检。"""
    d = get_doc(db, doc_id)
    if body.content != d.content:
        db.add(
            KbDocVersion(
                doc_id=d.id, version=d.version, content=d.content, note=body.note or "更新内容", created_by=user.id
            )
        )
        d.version += 1
        d.content = body.content
        d.scan = scan_text(db, body.content)
        d.scan_ok = not d.scan
    d.title, d.effective_at, d.expires_at = body.title, body.effective_at, body.expires_at
    d.updated_at = utcnow()
    affected = "、".join(a.name for a in agents_using_kb(db, d.kb_id)) or "无"
    audit(db, user, "kb", "更新文档", d.title, f"v{d.version}；影响智能体：{affected}")
    db.commit()
    return {"ok": True, "version": d.version}


@router.post("/docs/{doc_id}/confirm-scan")
def confirm_scan(doc_id: int, user: User = Depends(module("kb", write=True)), db: Session = Depends(get_db)):
    """预检命中的内容已人工核实（如公开的服务电话），确认可以入库。"""
    d = get_doc(db, doc_id)
    d.scan_ok = True
    audit(db, user, "kb", "确认预检", d.title, "；".join(f"{s['kind']} {s['text']}" for s in d.scan))
    db.commit()
    return {"ok": True}


@router.delete("/docs/{doc_id}")
def delete_doc(doc_id: int, user: User = Depends(module("kb", write=True)), db: Session = Depends(get_db)):
    d = get_doc(db, doc_id)
    audit(db, user, "kb", "删除文档", d.title)
    db.delete(d)
    db.commit()
    return {"ok": True}


@router.get("/search")
def search(q: str, user: User = Depends(module("kb")), db: Session = Depends(get_db)):
    return search_kb(db, q, None, limit=8)


# ---------- 标准问答 ----------


def qa_out(s: QaSample, kbs: dict[int, str]) -> dict:
    return {
        "id": s.id,
        "kb_id": s.kb_id,
        "kb_name": kbs.get(s.kb_id or 0, "—"),
        "question": s.question,
        "answer": s.answer,
        "keywords": s.keywords,
        "updated_at": iso(s.updated_at),
    }


@router.get("/qa")
def qa_list(user: User = Depends(module("kb")), db: Session = Depends(get_db)):
    kbs = {k.id: k.name for k in db.scalars(select(KnowledgeBase))}
    return [qa_out(s, kbs) for s in db.scalars(select(QaSample).order_by(QaSample.updated_at.desc()))]


class QaIn(BaseModel):
    kb_id: int | None = None
    question: str = Field(min_length=1, max_length=200)
    answer: str = Field(min_length=1, max_length=2000)
    keywords: list[str] = []


@router.post("/qa")
def qa_create(body: QaIn, user: User = Depends(module("kb", write=True)), db: Session = Depends(get_db)):
    s = QaSample(**body.model_dump(), updated_by=user.id)
    db.add(s)
    audit(db, user, "kb", "新增标准问答", body.question)
    db.commit()
    return {"id": s.id}


@router.put("/qa/{qa_id}")
def qa_update(qa_id: int, body: QaIn, user: User = Depends(module("kb", write=True)), db: Session = Depends(get_db)):
    s = db.get(QaSample, qa_id)
    if not s:
        raise HTTPException(404, "没有这条问答")
    for k, v in body.model_dump().items():
        setattr(s, k, v)
    s.updated_by, s.updated_at = user.id, utcnow()
    audit(db, user, "kb", "修改标准问答", body.question)
    db.commit()
    return {"ok": True}


@router.delete("/qa/{qa_id}")
def qa_delete(qa_id: int, user: User = Depends(module("kb", write=True)), db: Session = Depends(get_db)):
    s = db.get(QaSample, qa_id)
    if not s:
        raise HTTPException(404, "没有这条问答")
    audit(db, user, "kb", "删除标准问答", s.question)
    db.delete(s)
    db.commit()
    return {"ok": True}


@router.get("/agents-of/{kb_id}")
def agents_of(kb_id: int, user: User = Depends(module("kb")), db: Session = Depends(get_db)):
    return [{"id": a.id, "name": a.name} for a in agents_using_kb(db, kb_id)]
